import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { AuthContext } from '../workers/r2-storage/src/auth';
import { exportOwnerBackup } from '../workers/r2-storage/src/backupExport';
import { importOwnerBackupData } from '../workers/r2-storage/src/backupRoute';
import {
  getAdminBookAccessDetail,
  putAdminBookAccessConfig,
} from '../workers/r2-storage/src/bookChapterAccessAdminDb';
import {
  assertGuestBookEffectiveAccess,
  computeGuestLockedChapterKeys,
  loadBookAccessSnapshot,
  loadGuestLockedChapterKeysForBook,
  resolveGuestBookLocked,
  resolveParentExplicitGrant,
} from '../workers/r2-storage/src/bookChapterAccessDb';
import type { Env } from '../workers/r2-storage/src/booksDb';
import { announceDiscordReleases } from '../workers/r2-storage/src/discordRelease';
import { loadGuestBookAccessAndPackBatch } from '../workers/r2-storage/src/guestAccessBatchDb';
import {
  cleanupOldShelfAccessAfterRename,
  getAdminShelfAccessOverview,
  loadShelfAccessSnapshot,
  prepareShelfAccessForRename,
  putAdminShelfAccessConfig,
} from '../workers/r2-storage/src/shelfAccessDb';
import { createMockD1Database } from './helpers/mockD1';

const WORKER_SCHEMA_SQL = readFileSync(
  resolve(process.cwd(), 'workers', 'r2-storage', 'schema.sql'),
  'utf8',
);
const MIGRATION_0020_SQL = readFileSync(
  resolve(process.cwd(), 'workers', 'r2-storage', 'migrations', '0020_discord_roles_and_chapter_sync.sql'),
  'utf8',
);

function makeGuestAuth(userId: string, discordRoles: string[] = []): AuthContext {
  return {
    role: 'guest',
    userId,
    expiresAt: Date.now() + 86_400_000,
    tokenSignature: 'sig-guest',
    sessionId: 'sess-guest-1234567890',
    discordUsername: `user_${userId.slice(-4)}`,
    discordRoles,
    rolesSyncedAt: Date.now(),
  };
}

function makeOwnerAuth(): AuthContext {
  return {
    role: 'owner',
    userId: 'owner',
    expiresAt: Date.now() + 86_400_000,
    tokenSignature: 'sig-owner',
  };
}

function makeTestEnv(
  mockDb: ReturnType<typeof createMockD1Database>,
  overrides: Partial<Env> = {},
): Env {
  return {
    DB: mockDb,
    BOOKS_BUCKET: {
      get: async () => null,
    } as unknown as R2Bucket,
    APP_ORIGINS: 'https://ofu.lol',
    PUBLIC_APP_URL: 'https://ofu.lol',
    ACCESS_PASSCODE: 'secret-owner-pass-2026',
    AUTH_SECRET: 'hmac-signing-secret-2026',
    ...overrides,
  } as unknown as Env;
}

function seedBookWithPack(
  db: ReturnType<typeof createMockD1Database>,
  bookId: string,
  title: string,
  shelf: string,
): void {
  const now = new Date().toISOString();
  db.raw.exec(`
    INSERT INTO books (id, title, author, shelf, cover_color, file_key, file_type, file_size, cover_size, created_at)
    VALUES ('${bookId}', '${title.replace(/'/g, "''")}', 'Author A', '${shelf.replace(/'/g, "''")}', '#222222', 'books/${bookId}.epub', 'epub', 1000, 0, '${now}');
    INSERT INTO book_guest_packs (book_id, pack_key, pack_size, chapter_count, manifest_json, updated_at)
    VALUES (
      '${bookId}',
      'guest-packs/${bookId}.pack',
      200,
      3,
      '{"chapters":[{"id":"ch-1","title":"Chương 1","offset":0,"length":10},{"id":"ch-2","title":"Chương 2","offset":10,"length":10},{"id":"ch-3","title":"Chương 3","offset":20,"length":10}],"media":[]}',
      ${Date.now()}
    );
  `);
}

describe('Discord Release — Chế độ Có ping role và Không ping (QĐ-3 = 3A)', () => {
  it('gửi ping role khi pingRole=true và gửi im lặng (0 ping) khi pingRole=false', async () => {
    const db = createMockD1Database(WORKER_SCHEMA_SQL);
    seedBookWithPack(db, 'book_ping_001', 'Re:Zero - Tập 1', 'Re:Zero');

    const sentPayloads: Array<Record<string, unknown>> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: 'msg-1' }), { status: 200 });
    }) as typeof fetch;

    try {
      const env = makeTestEnv(db, {
        DISCORD_BOT_TOKEN: 'bot-token-test',
        DISCORD_RELEASE_CHANNEL_ID: '123456789012345678',
        DISCORD_RELEASE_ROLE_ID: '999888777666555444',
      });

      const pingRes = await announceDiscordReleases(env, {
        bookIds: ['book_ping_001'],
        pingRole: true,
      });
      assert.equal(pingRes.ok, true);
      assert.equal(pingRes.pingEnabled, true);
      assert.equal(pingRes.pingedRoles, 1);
      assert.match(pingRes.message, /có ping role/i);
      assert.equal(sentPayloads[0].content, '<@&999888777666555444>');
      assert.deepEqual(sentPayloads[0].allowed_mentions, {
        parse: [],
        roles: ['999888777666555444'],
      });

      const silentRes = await announceDiscordReleases(env, {
        bookIds: ['book_ping_001'],
        pingRole: false,
      });
      assert.equal(silentRes.ok, true);
      assert.equal(silentRes.pingEnabled, false);
      assert.equal(silentRes.pingedRoles, 0);
      assert.match(silentRes.message, /im lặng \(không ping\)/i);
      assert.equal('content' in sentPayloads[1], false);
      assert.deepEqual(sentPayloads[1].allowed_mentions, { parse: [] });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Phân quyền Role đặc biệt (1A) & Đồng bộ khoá Chương với Bộ/Tập (2A)', () => {
  it('hàm thuần resolveParentExplicitGrant & computeGuestLockedChapterKeys xử lý đúng cả 4 kịch bản', () => {
    // Kịch bản A: Bộ restricted + khách được cấp ở Bộ + chương khoá inheritParent=true -> MỞ
    assert.equal(
      resolveParentExplicitGrant({
        bookAccessMode: 'inherit',
        hasBookDirectGrant: false,
        isShelfRestricted: true,
        hasShelfDirectGrant: true,
      }),
      true,
    );
    const unlockedByParent = computeGuestLockedChapterKeys({
      chapterRules: [
        { chapterKey: 'ch-2', inheritParent: true },
        { chapterKey: 'ch-3', inheritParent: false },
      ],
      chapterUserGrantedKeys: new Set(),
      chapterRoleGrantedKeys: new Set(),
      hasParentExplicitGrant: true,
    });
    assert.equal(unlockedByParent.has('ch-2'), false);
    assert.equal(unlockedByParent.has('ch-3'), true);

    // Kịch bản B: Bộ restricted + Tập 1 public đọc thử -> khách thường không kế thừa, VIP kế thừa
    assert.equal(
      resolveParentExplicitGrant({
        bookAccessMode: 'public',
        hasBookDirectGrant: false,
        isShelfRestricted: true,
        hasShelfDirectGrant: false,
      }),
      false,
    );
    assert.equal(
      resolveParentExplicitGrant({
        bookAccessMode: 'public',
        hasBookDirectGrant: false,
        isShelfRestricted: true,
        hasShelfDirectGrant: true,
      }),
      true,
    );
  });

  it('D1 đầy đủ: Role đặc biệt mở Bộ/Tập/Chương và khoá Chương tự đồng bộ quyền Bộ cho cá nhân & Role', async () => {
    const db = createMockD1Database(WORKER_SCHEMA_SQL);
    seedBookWithPack(db, 'book_sync_vol1', 'SAO - Tập 1', 'Sword Art Online');
    seedBookWithPack(db, 'book_sync_vol2', 'SAO - Tập 2', 'Sword Art Online');

    const VIP_ROLE = '777111222333444555';
    const USER_ALLOWED = '100000000000000001';
    const USER_VIP = '100000000000000002';
    const USER_OUTSIDER = '100000000000000003';

    // 1) Khoá Bộ cho Role VIP + ngoại lệ USER_ALLOWED
    const shelfSave = await putAdminShelfAccessConfig(db, {
      shelfName: 'Sword Art Online',
      mode: 'restricted',
      allowedUsers: [{ discordUserId: USER_ALLOWED, label: 'Bạn A' }],
      allowedRoles: [{ roleId: VIP_ROLE, roleName: 'VIP' }],
    });
    assert.equal(shelfSave.summary?.allowedCount, 1);
    assert.equal(shelfSave.summary?.allowedRoleCount, 1);

    // 2) Tập 1 mở công khai đọc thử, khoá ch-2 (đồng bộ Bộ) và ch-3 (tắt đồng bộ, chỉ mở riêng ch-3 cho USER_VIP qua role)
    await putAdminBookAccessConfig(db, 'book_sync_vol1', {
      mode: 'public',
      allowedUsers: [],
      allowedRoles: [],
      chapters: [
        { chapterKey: 'ch-2', inheritParent: true, allowedUsers: [], allowedRoles: [] },
        {
          chapterKey: 'ch-3',
          inheritParent: false,
          allowedUsers: [],
          allowedRoles: [{ roleId: VIP_ROLE, roleName: 'VIP' }],
        },
      ],
    });

    // 3) Tập 2 thừa kế Bộ, khoá ch-2 (đồng bộ Bộ) — không thêm USER_ALLOWED vào ch-2
    await putAdminBookAccessConfig(db, 'book_sync_vol2', {
      mode: 'inherit',
      allowedUsers: [],
      allowedRoles: [],
      chapters: [{ chapterKey: 'ch-2', inheritParent: true, allowedUsers: [], allowedRoles: [] }],
    });

    const authAllowedUser = makeGuestAuth(USER_ALLOWED, []);
    const authVipRole = makeGuestAuth(USER_VIP, [VIP_ROLE]);
    const authOutsider = makeGuestAuth(USER_OUTSIDER, []);

    // Khách thường: Tập 2 bị chặn 403; Tập 1 đọc được ch-1 nhưng bị khoá ch-2 & ch-3
    await assert.rejects(
      () => assertGuestBookEffectiveAccess(db, authOutsider, 'book_sync_vol2'),
      /chỉ mở quyền đọc/i,
    );
    await assertGuestBookEffectiveAccess(db, authOutsider, 'book_sync_vol1');
    const outsiderVol1Batch = await loadGuestBookAccessAndPackBatch(
      db,
      authOutsider,
      'book_sync_vol1',
    );
    assert.equal(outsiderVol1Batch.lockedChapterKeys.has('ch-1'), false);
    assert.equal(outsiderVol1Batch.lockedChapterKeys.has('ch-2'), true);
    assert.equal(outsiderVol1Batch.lockedChapterKeys.has('ch-3'), true);

    // USER_ALLOWED (được cấp ở Bộ): tự động mở ch-2 ở CẢ Tập 1 (public) lẫn Tập 2 (inherit) mà không phải cấp lại!
    // Nhưng ch-3 ở Tập 1 đã tắt đồng bộ (inheritParent=false) nên vẫn khoá với USER_ALLOWED.
    const allowedVol1Batch = await loadGuestBookAccessAndPackBatch(
      db,
      authAllowedUser,
      'book_sync_vol1',
    );
    assert.equal(allowedVol1Batch.lockedChapterKeys.has('ch-2'), false);
    assert.equal(allowedVol1Batch.lockedChapterKeys.has('ch-3'), true);

    const allowedVol2Batch = await loadGuestBookAccessAndPackBatch(
      db,
      authAllowedUser,
      'book_sync_vol2',
    );
    assert.equal(allowedVol2Batch.lockedChapterKeys.has('ch-2'), false);

    // Kiểm tra đồng nhất giữa loadGuestLockedChapterKeysForBook và batch
    const directLockedVol2 = await loadGuestLockedChapterKeysForBook(
      db,
      authAllowedUser,
      'book_sync_vol2',
    );
    assert.equal(directLockedVol2.size, 0);

    // USER_VIP (chỉ có Role VIP, không nằm trong danh sách user): tự động mở Tập 2 + mọi chương ch-2 & ch-3!
    const vipShelfSnap = await loadShelfAccessSnapshot(db, authVipRole);
    const vipBookSnap = await loadBookAccessSnapshot(db, authVipRole);
    assert.equal(
      resolveGuestBookLocked('book_sync_vol2', 'sword art online', vipShelfSnap, vipBookSnap),
      false,
    );
    const vipVol1Batch = await loadGuestBookAccessAndPackBatch(db, authVipRole, 'book_sync_vol1');
    assert.equal(vipVol1Batch.lockedChapterKeys.size, 0);
    const vipVol2Batch = await loadGuestBookAccessAndPackBatch(db, authVipRole, 'book_sync_vol2');
    assert.equal(vipVol2Batch.lockedChapterKeys.size, 0);

    // Kiểm tra Admin detail & owner summary trả đúng allowedRoleCount & inheritParent
    const ownerSnap = await loadShelfAccessSnapshot(db, makeOwnerAuth());
    assert.equal(ownerSnap.ownerShelfAccess['sword art online']?.allowedRoleCount, 1);
    const detail = await getAdminBookAccessDetail(db, 'book_sync_vol1');
    assert.equal(detail.shelfAllowedCount, 1);
    assert.equal(detail.shelfAllowedRoleCount, 1);
    assert.equal(detail.chapters.find((c) => c.chapterKey === 'ch-2')?.inheritParent, true);
    assert.equal(detail.chapters.find((c) => c.chapterKey === 'ch-3')?.inheritParent, false);
    assert.equal(detail.chapters.find((c) => c.chapterKey === 'ch-3')?.allowedRoles.length, 1);

    // Đổi tên kệ bảo toàn shelf_role_grants
    await prepareShelfAccessForRename(db, 'Sword Art Online', 'SAO Main');
    await cleanupOldShelfAccessAfterRename(db, 'Sword Art Online', 'SAO Main');
    const overviewAfterRename = await getAdminShelfAccessOverview(db);
    const renamedRule = overviewAfterRename.rules.find((r) => r.shelfKey === 'sao main');
    assert.ok(renamedRule);
    assert.equal(renamedRule.allowedRoles.length, 1);
    assert.equal(renamedRule.allowedRoles[0].roleId, VIP_ROLE);

    // Backup export & restore replace bảo toàn trọn vẹn roleGrants & inheritParent
    const env = makeTestEnv(db);
    const exported = await exportOwnerBackup(env);
    assert.equal(exported.data.accessRules.shelves[0]?.roleGrants?.length, 1);
    const ch3Export = exported.data.accessRules.chapters.find(
      (c) => c.bookId === 'book_sync_vol1' && c.chapterKey === 'ch-3',
    );
    assert.equal(ch3Export?.inheritParent, false);
    assert.equal(ch3Export?.roleGrants?.length, 1);

    await importOwnerBackupData(env, exported, 'replace');
    const detailAfterRestore = await getAdminBookAccessDetail(db, 'book_sync_vol1');
    assert.equal(detailAfterRestore.chapters.find((c) => c.chapterKey === 'ch-3')?.inheritParent, false);
    assert.equal(detailAfterRestore.chapters.find((c) => c.chapterKey === 'ch-3')?.allowedRoles.length, 1);
  });

  it('migration 0020 áp dụng sạch trên lược đồ D1 cũ chưa có cột discord_roles_json / inherit_parent', () => {
    const legacyDb = createMockD1Database(`
      CREATE TABLE books (id TEXT PRIMARY KEY);
      CREATE TABLE discord_access (
        discord_user_id TEXT PRIMARY KEY,
        discord_username TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE chapter_access_rules (
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        chapter_key TEXT NOT NULL,
        access_mode TEXT NOT NULL DEFAULT 'restricted',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (book_id, chapter_key)
      );
    `);
    legacyDb.raw.exec(MIGRATION_0020_SQL);
    const cols = legacyDb.raw
      .prepare('PRAGMA table_info(chapter_access_rules)')
      .all() as Array<{ name: string }>;
    assert.ok(cols.some((c) => c.name === 'inherit_parent'));
    const daCols = legacyDb.raw
      .prepare('PRAGMA table_info(discord_access)')
      .all() as Array<{ name: string }>;
    assert.ok(daCols.some((c) => c.name === 'discord_roles_json'));
    assert.ok(daCols.some((c) => c.name === 'roles_synced_at'));
    legacyDb.close();
  });
});
