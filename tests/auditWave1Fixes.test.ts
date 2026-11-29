import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { Book } from '../src/types';
import {
  UNCLASSIFIED_SYNC_SHELF_KEY,
  buildProtectionSyncShelfOptions,
  filterProtectionSyncBooks,
} from '../src/lib/guestPackBatchSync';
import {
  filterSelectedIdsByVisibleBooks,
  selectVisibleBooksByIds,
} from '../src/lib/libraryFiltering';
import {
  authenticatePasscodeOrKey,
  createSignedToken,
  sha256Hex,
  verifyAuth,
} from '../workers/r2-storage/src/auth';
import {
  MAX_ATOMIC_REPLACE_STATEMENTS,
  importOwnerBackupData,
} from '../workers/r2-storage/src/backupRoute';
import {
  OWNER_BACKUP_APP_ID,
  OWNER_BACKUP_SCHEMA_VERSION,
} from '../workers/r2-storage/src/backupSchema';
import { handleBookFileReplace } from '../workers/r2-storage/src/bookReplaceRoute';
import { assertGuestMediaInUnlockedChaptersFast } from '../workers/r2-storage/src/guestAccessBatchDb';
import worker from '../workers/r2-storage/src/index';
import { revokeOwnerSessionsBefore } from '../workers/r2-storage/src/securityStateDb';
import { loadVisibleShelfRelations } from '../workers/r2-storage/src/shelfRelationsDb';
import {
  ORPHAN_SAFE_AGE_MS,
  cleanupOrphanR2Storage,
  reconcileR2Storage,
} from '../workers/r2-storage/src/storageReconcileRoute';
import { createMockD1Database } from './helpers/mockD1';
import { createMockR2Bucket, gzipStringToBytes, makeWorkerEnv } from './helpers/mockR2';

const WORKER_SCHEMA_SQL = readFileSync(
  resolve(process.cwd(), 'workers', 'r2-storage', 'schema.sql'),
  'utf8',
);

describe('Audit Wave 1 (Worker) — Backup replace nguyên tử (#1) & shelf_relations merge (#37)', () => {
  it('chế độ replace chạy đúng 1 db.batch() duy nhất (multi-row) và trả 413 trước khi DELETE nếu > 500 lệnh', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const mockR2 = createMockR2Bucket();
    try {
      await mockDb
        .prepare(
          `INSERT INTO books (id, title, author, shelf, file_key, file_type, created_at)
           VALUES ('book-b1-0001', 'Vol 1', 'Author', 'Shelf A', 'books/b1.epub', 'epub', '2026-11-29')`,
        )
        .run();
      await mockDb
        .prepare(
          `INSERT INTO shelf_access_rules (shelf_key, access_mode, updated_at)
           VALUES ('shelf a', 'restricted', 5000)`,
        )
        .run();

      let replaceBatchCalls = 0;
      let lastBatchSize = 0;
      const countingDb = {
        prepare: mockDb.prepare,
        batch: async (stmts: Parameters<typeof mockDb.batch>[0]) => {
          if (stmts.some((s) => s._sql.includes('DELETE FROM reading_progress'))) {
            replaceBatchCalls += 1;
            lastBatchSize = stmts.length;
          }
          return mockDb.batch(stmts);
        },
      };
      const env = makeWorkerEnv(countingDb, mockR2);

      const collections = Array.from({ length: 30 }, (_, i) => ({
        id: `col-${String(i).padStart(6, '0')}`,
        name: `Collection ${i}`,
        description: null,
        sortOrder: i,
        shelfKeys: ['shelf a'],
        createdAt: 1000 + i,
        updatedAt: 1000 + i,
      }));
      const shelfAccessRules = Array.from({ length: 45 }, (_, i) => ({
        shelfKey: `shelf-${i}`,
        mode: 'restricted' as const,
        updatedAt: 2000 + i,
        grants: [{ discordUserId: '100000000000000001', label: 'A', createdAt: 2000 }],
      }));

      const res = await importOwnerBackupData(
        env,
        {
          app: OWNER_BACKUP_APP_ID,
          schemaVersion: OWNER_BACKUP_SCHEMA_VERSION,
          data: {
            collections,
            accessRules: { shelves: shelfAccessRules, books: [], chapters: [] },
          },
        },
        'replace',
      );
      assert.equal(res.ok, true);
      assert.equal(replaceBatchCalls, 1);
      assert.ok(lastBatchSize > 15 && lastBatchSize < 35);

      // Vượt trần MAX_ATOMIC_REPLACE_STATEMENTS (500): 4.000 highlights = 500 INSERT + 15 DELETE = 515 > 500
      replaceBatchCalls = 0;
      const oversizedHighlights = Array.from({ length: 4000 }, (_, i) => ({
        id: `hl-${String(i).padStart(6, '0')}`,
        bookId: 'book-b1-0001',
        chapterId: 'ch-1',
        chapterIndex: 0,
        chapterTitle: 'Ch 1',
        quoteText: `Quote ${i}`,
        note: null,
        color: 'amber',
        locatorJson: null,
        createdAt: 3000 + i,
      }));
      await assert.rejects(
        () =>
          importOwnerBackupData(
            env,
            {
              app: OWNER_BACKUP_APP_ID,
              schemaVersion: OWNER_BACKUP_SCHEMA_VERSION,
              data: { highlights: oversizedHighlights },
            },
            'replace',
          ),
        (err: { status?: number }) => err?.status === 413,
      );
      assert.equal(replaceBatchCalls, 0);
      assert.equal(MAX_ATOMIC_REPLACE_STATEMENTS, 500);
      const remainingRules = await mockDb
        .prepare('SELECT COUNT(*) AS cnt FROM shelf_access_rules')
        .first<{ cnt: number }>();
      assert.equal(remainingRules?.cnt, 45);
    } finally {
      mockDb.close();
    }
  });

  it('merge xoá cạnh ngược shelf_relations (#37) và loadVisibleShelfRelations ưu tiên created_at DESC', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const env = makeWorkerEnv(mockDb, createMockR2Bucket());
    try {
      await mockDb
        .prepare(
          `INSERT INTO shelf_relations (source_shelf_key, target_shelf_key, relation_type, created_at)
           VALUES ('bộ b', 'bộ a', 'sequel', 1000)`,
        )
        .run();

      await importOwnerBackupData(
        env,
        {
          app: OWNER_BACKUP_APP_ID,
          schemaVersion: OWNER_BACKUP_SCHEMA_VERSION,
          data: {
            shelfRelations: [
              { sourceShelfKey: 'bộ a', targetShelfKey: 'bộ b', relationType: 'sequel', createdAt: 5000 },
            ],
          },
        },
        'merge',
      );

      const allRows = await mockDb
        .prepare('SELECT source_shelf_key, target_shelf_key FROM shelf_relations')
        .all<{ source_shelf_key: string; target_shelf_key: string }>();
      assert.equal(allRows.results?.length, 1);
      assert.equal(allRows.results?.[0]?.source_shelf_key, 'bộ a');
      assert.equal(allRows.results?.[0]?.target_shelf_key, 'bộ b');

      await mockDb
        .prepare(
          `INSERT INTO shelf_relations (source_shelf_key, target_shelf_key, relation_type, created_at)
           VALUES ('bộ b', 'bộ a', 'spinoff', 2000)`,
        )
        .run();
      const visible = await loadVisibleShelfRelations(
        mockDb as unknown as D1Database,
        { role: 'owner', userId: 'owner', expiresAt: Date.now() + 60_000, tokenSignature: 'sig' },
        new Set(['bộ a', 'bộ b']),
        new Set(),
      );
      assert.equal(visible.length, 1);
      assert.equal(visible[0].sourceShelfKey, 'bộ a');
      assert.equal(visible[0].relationType, 'sequel');
    } finally {
      mockDb.close();
    }
  });
});

describe('Audit Wave 1 (Worker) — Reconcile fail-closed (#2) & partialScan / head cleanup (#35)', () => {
  it('ném 503 fail-closed khi book_guest_packs lỗi D1 tạm thời và gắn partialScan/diffBytes=null khi quét từng phần', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const now = 1_790_000_000_000;
    const oldDate = new Date(now - ORPHAN_SAFE_AGE_MS - 3_600_000);
    const mockR2 = createMockR2Bucket(
      [
        { key: 'books/a.epub', size: 1000, uploaded: oldDate },
        { key: 'guest-packs/a.pack', size: 500, uploaded: oldDate },
        { key: 'books/orphan-tail.epub', size: 400, uploaded: oldDate },
      ],
      1,
    );
    try {
      await mockDb
        .prepare(
          `INSERT INTO books (id, title, author, shelf, file_key, file_type, file_size, created_at)
           VALUES ('book-rec-001', 'Tập 1', 'Author', 'Shelf', 'books/a.epub', 'epub', 1000, '2026-11-29')`,
        )
        .run();
      await mockDb
        .prepare(
          `INSERT INTO book_guest_packs (book_id, pack_key, pack_size, chapter_count, manifest_json, updated_at)
           VALUES ('book-rec-001', 'guest-packs/a.pack', 500, 1, '{"v":1,"chapters":[],"media":[]}', 1000)`,
        )
        .run();

      const flakyDb = {
        prepare(sql: string) {
          if (sql.includes('book_guest_packs')) {
            return { all: async () => { throw new Error('D1_ERROR: transient timeout'); } };
          }
          return mockDb.prepare(sql);
        },
        batch: mockDb.batch,
      };
      await assert.rejects(
        () => reconcileR2Storage(makeWorkerEnv(flakyDb, mockR2), new URL('https://worker.test/api/admin/storage/reconcile'), now),
        (err: { status?: number }) => err?.status === 503,
      );
      await assert.rejects(
        () => cleanupOrphanR2Storage(makeWorkerEnv(flakyDb, mockR2), { keys: ['guest-packs/a.pack'] }, now),
        (err: { status?: number }) => err?.status === 503,
      );
      assert.equal(mockR2.store.has('guest-packs/a.pack'), true);

      const partial = await reconcileR2Storage(
        makeWorkerEnv(mockDb, mockR2),
        new URL('https://worker.test/api/admin/storage/reconcile?maxPages=1&limit=1'),
        now,
      );
      assert.equal(partial.partialScan, true);
      assert.equal(partial.diffBytes, null);
      assert.equal(partial.missingInR2Count, null);

      const listBefore = mockR2.listCalls;
      const cleaned = await cleanupOrphanR2Storage(
        makeWorkerEnv(mockDb, mockR2),
        { keys: ['guest-packs/a.pack', 'books/orphan-tail.epub'] },
        now,
      );
      assert.equal(mockR2.listCalls, listBefore);
      assert.deepEqual(cleaned.deletedKeys, ['books/orphan-tail.epub']);
      assert.equal(cleaned.skippedActiveCount, 1);
      assert.equal(mockR2.store.has('guest-packs/a.pack'), true);
      assert.equal(mockR2.store.has('books/orphan-tail.epub'), false);
    } finally {
      mockDb.close();
    }
  });
});

describe('Audit Wave 1 (Worker) — Ban 401 (#4), Owner minIat (#51), Replace (#5), RateLimit (#7), Legacy 2000ch (#50)', () => {
  it('verifyAuth trả 401 khi Guest bị ban (#4), login giữ 403 và Owner login ép iat > owner_min_iat (#51)', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const env = makeWorkerEnv(mockDb, createMockR2Bucket());
    try {
      const future = Date.now() + 60_000;
      const keyPlain = 'ABCDEFGHJKLM';
      const keyHash = await sha256Hex(keyPlain);
      await mockDb
        .prepare(
          `INSERT INTO discord_access (discord_user_id, discord_username, key_hash, key_expires_at, active_session_id, session_expires_at, is_banned, updated_at)
           VALUES ('500000000000000005', 'BannedUser', ?, ?, 'sess-1234567890abcdef', ?, 1, 1000)`,
        )
        .bind(keyHash, future, future)
        .run();

      await assert.rejects(
        () => authenticatePasscodeOrKey(keyPlain, env, mockDb as unknown as D1Database),
        (err: { status?: number }) => err?.status === 403,
      );

      const bannedToken = await createSignedToken(env, {
        sub: 'discord:500000000000000005',
        role: 'guest',
        sid: 'sess-1234567890abcdef',
        exp: future,
      });
      await assert.rejects(
        () =>
          verifyAuth(
            new Request('https://worker.test/api/books', { headers: { Authorization: `Bearer ${bannedToken}` } }),
            env,
            mockDb as unknown as D1Database,
          ),
        (err: { status?: number; message?: string }) =>
          err?.status === 401 && Boolean(err?.message?.includes('ngưng quyền')),
      );

      await revokeOwnerSessionsBefore(mockDb as unknown as D1Database, Date.now() + 5000);
      const freshOwner = await authenticatePasscodeOrKey('owner-secret-2026', env, mockDb as unknown as D1Database);
      const ctx = await verifyAuth(
        new Request('https://worker.test/api/auth/session', { headers: { Authorization: `Bearer ${freshOwner.token}` } }),
        env,
        mockDb as unknown as D1Database,
      );
      assert.equal(ctx.role, 'owner');
    } finally {
      mockDb.close();
    }
  });

  it('handleBookFileReplace gộp DELETE book_guest_packs cùng batch UPDATE (#5) và giữ gói khi quota lỗi', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const mockR2 = createMockR2Bucket([
      { key: 'books/b-rep-old.epub', size: 400, uploaded: new Date(1000) },
      { key: 'guest-packs/b-rep-old.pack', size: 100, uploaded: new Date(1000) },
    ]);
    const env = makeWorkerEnv(mockDb, mockR2, {
      STORAGE_LIMIT_BYTES: '500',
      ALLOW_INSECURE_DEV_NO_AUTH: 'true',
      ACCESS_PASSCODE: '',
    });
    try {
      await mockDb
        .prepare(
          `INSERT INTO books (id, title, author, shelf, file_key, file_type, file_size, cover_size, created_at)
           VALUES ('book-rep-0002', 'Vol', 'Author', 'S', 'books/b-rep-old.epub', 'epub', 400, 0, '2026-11-29')`,
        )
        .run();
      await mockDb
        .prepare(
          `INSERT INTO book_guest_packs (book_id, pack_key, pack_size, chapter_count, manifest_json, updated_at)
           VALUES ('book-rep-0002', 'guest-packs/b-rep-old.pack', 100, 1, '{"v":1,"chapters":[],"media":[]}', 1000)`,
        )
        .run();

      await assert.rejects(
        () =>
          handleBookFileReplace(
            new Request('https://worker.test/api/books/book-rep-0002/replace-file', {
              method: 'PUT',
              headers: { 'X-File-Type': 'epub', 'X-File-Size': '100' },
              body: new Uint8Array(600).fill(0x50),
            }),
            env,
            'book-rep-0002',
          ),
        (err: { status?: number }) => err?.status === 413,
      );
      const pack = await mockDb
        .prepare('SELECT pack_key FROM book_guest_packs WHERE book_id = ?')
        .bind('book-rep-0002')
        .first<{ pack_key: string }>();
      assert.equal(pack?.pack_key, 'guest-packs/b-rep-old.pack');
    } finally {
      mockDb.close();
    }
  });

  it('/toc?includeChapter gắn X-RateLimit-Remaining, mở CORS và trả initialChapterRateLimited khi 429 (#7)', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const chGz = await gzipStringToBytes(JSON.stringify({ title: 'Ch 1', blocks: [{ kind: 'p', spans: [{ t: 'Hi' }] }] }));
    const mockR2 = createMockR2Bucket([
      { key: 'guest-packs/book-rl-01.pack', size: chGz.byteLength, uploaded: new Date(), bytes: chGz },
    ]);
    const env = makeWorkerEnv(mockDb, mockR2);
    try {
      const now = Date.now();
      const sid = 'sess-rl-1234567890abcdef';
      const manifest = JSON.stringify({
        v: 1,
        chapters: [{ id: 'ch-1', title: 'Ch 1', offset: 0, length: chGz.byteLength }],
        media: [],
      });
      await mockDb.batch([
        mockDb.prepare(
          `INSERT INTO books (id, title, author, shelf, file_key, file_type, created_at)
           VALUES ('book-rl-01', 'Vol 1', 'Author', 'LN', 'books/rl.epub', 'epub', '2026-11-29')`,
        ),
        mockDb.prepare(
          `INSERT INTO book_guest_packs (book_id, pack_key, pack_size, chapter_count, manifest_json, updated_at)
           VALUES ('book-rl-01', 'guest-packs/book-rl-01.pack', ?, 1, ?, ?)`,
        ).bind(chGz.byteLength, manifest, now),
        mockDb.prepare(
          `INSERT INTO discord_access (discord_user_id, discord_username, active_session_id, session_expires_at, rl_tokens, rl_updated_at, updated_at)
           VALUES ('600000000000000006', 'Reader', ?, ?, 5, ?, ?)`,
        ).bind(sid, now + 60_000, now, now),
      ]);

      const guestToken = await createSignedToken(env, {
        sub: 'discord:600000000000000006',
        role: 'guest',
        sid,
        exp: now + 60_000,
      });

      const okRes = await worker.fetch(
        new Request('https://worker.test/api/guest/books/book-rl-01/toc?includeChapter=0', {
          headers: { Origin: 'https://ofu.lol', Authorization: `Bearer ${guestToken}` },
        }),
        env,
      );
      assert.equal(okRes.status, 200);
      assert.ok(okRes.headers.get('Access-Control-Expose-Headers')?.includes('X-RateLimit-Remaining'));
      assert.ok(Number(okRes.headers.get('X-RateLimit-Remaining')) >= 3.9);

      await mockDb
        .prepare("UPDATE discord_access SET rl_tokens = 0, rl_updated_at = ? WHERE discord_user_id = '600000000000000006'")
        .bind(Date.now())
        .run();
      const rlRes = await worker.fetch(
        new Request('https://worker.test/api/guest/books/book-rl-01/toc?includeChapter=0', {
          headers: { Origin: 'https://ofu.lol', Authorization: `Bearer ${guestToken}` },
        }),
        env,
      );
      assert.equal(rlRes.status, 200);
      const rlBody = (await rlRes.json()) as {
        initialChapter?: unknown;
        initialChapterRateLimited?: { retryAfterSec: number; message: string };
      };
      assert.equal(rlBody.initialChapter, undefined);
      assert.ok(rlBody.initialChapterRateLimited && rlBody.initialChapterRateLimited.retryAfterSec >= 3);
      assert.equal(Number(rlRes.headers.get('X-RateLimit-Remaining')), 0);
    } finally {
      mockDb.close();
    }
  });

  it('assertGuestMediaInUnlockedChaptersFast mở khoá ảnh sau chương 250 trên gói legacy (#50)', async () => {
    const emptyCh = await gzipStringToBytes(JSON.stringify({ title: 'Text', blocks: [{ kind: 'p', spans: [{ t: 'a' }] }] }));
    const mediaCh = await gzipStringToBytes(JSON.stringify({ title: 'Img', blocks: [{ kind: 'img', mediaIndex: 7 }] }));
    const combined = new Uint8Array(emptyCh.byteLength + mediaCh.byteLength);
    combined.set(emptyCh, 0);
    combined.set(mediaCh, emptyCh.byteLength);

    const mockR2 = createMockR2Bucket([
      { key: 'guest-packs/legacy-long-book.pack', size: combined.byteLength, uploaded: new Date(), bytes: combined },
    ]);
    const chapters = Array.from({ length: 270 }, (_, i) => ({
      id: `ch-${i}`,
      offset: i === 265 ? emptyCh.byteLength : 0,
      length: i === 265 ? mediaCh.byteLength : emptyCh.byteLength,
    }));

    await assertGuestMediaInUnlockedChaptersFast(
      mockR2 as unknown as R2Bucket,
      'guest-packs/legacy-long-book.pack',
      chapters,
      7,
      undefined,
      new Set(['ch-0']),
    );
    await assert.rejects(
      () =>
        assertGuestMediaInUnlockedChaptersFast(
          mockR2 as unknown as R2Bucket,
          'guest-packs/legacy-long-book.pack',
          chapters,
          99,
          undefined,
          new Set(['ch-0']),
        ),
      (err: { status?: number }) => err?.status === 403,
    );
  });
});

describe('Audit Wave 1 (Frontend) — Lọc Kho chưa phân loại (#17), Chọn nhiều (#20) & crimson-accent (#18)', () => {
  const mkBook = (id: string, title: string, shelf: string, guestReady: boolean): Book => ({
    id,
    title,
    author: 'Author',
    shelf,
    file_type: 'epub',
    file_size: 1000,
    cover_size: 0,
    cover_key: null,
    cover_color: '#333',
    file_key: `books/${id}.epub`,
    created_at: '2026-11-29',
    guest_ready: guestReady,
  });
  const sampleBooks: Book[] = [
    mkBook('b-unclassified-1', 'Truyện Lẻ A', '', false),
    mkBook('b-unclassified-2', 'Truyện Lẻ B', '   ', true),
    mkBook('b-series-1', 'SAO Tập 1', 'Sword Art Online', false),
  ];

  it('lọc "Kho chưa phân loại" trong AdminProtectionSyncTab khớp đúng sách shelf rỗng (#17)', () => {
    const options = buildProtectionSyncShelfOptions(sampleBooks);
    const unclassifiedOpt = options.find((opt) => opt.key === UNCLASSIFIED_SYNC_SHELF_KEY);
    assert.ok(unclassifiedOpt && unclassifiedOpt.total === 2 && unclassifiedOpt.missing === 1);
    assert.deepEqual(
      filterProtectionSyncBooks(sampleBooks, unclassifiedOpt.key, 'all', '').map((b) => b.id),
      ['b-unclassified-1', 'b-unclassified-2'],
    );
    assert.deepEqual(
      filterProtectionSyncBooks(sampleBooks, unclassifiedOpt.key, 'missing', '').map((b) => b.id),
      ['b-unclassified-1'],
    );
  });

  it('chọn nhiều tự lọc bỏ sách đang bị ẩn theo danh sách hiển thị (#20) và đăng ký màu crimson-accent (#18)', () => {
    const selected = new Set(['b-unclassified-1', 'b-unclassified-2', 'b-series-1']);
    const visibleOnly = [sampleBooks[2]];
    assert.deepEqual(Array.from(filterSelectedIdsByVisibleBooks(selected, visibleOnly)), ['b-series-1']);
    assert.deepEqual(selectVisibleBooksByIds(visibleOnly, selected).map((b) => b.id), ['b-series-1']);

    const twConfig = readFileSync(resolve(process.cwd(), 'tailwind.config.js'), 'utf8');
    const indexCss = readFileSync(resolve(process.cwd(), 'src', 'index.css'), 'utf8');
    assert.ok(twConfig.includes("'crimson-accent': 'rgb(var(--color-crimson) / <alpha-value>)'"));
    assert.ok(!indexCss.includes('.text-crimson-accent'));
    assert.ok(!indexCss.includes('.bg-crimson-accent'));
  });
});
