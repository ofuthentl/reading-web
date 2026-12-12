import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { AuthContext } from '../workers/r2-storage/src/auth';
import {
  type Env,
  deleteSingleBook,
  listBooksAndProgress,
} from '../workers/r2-storage/src/booksDb';
import {
  deleteAdminPopularOverride,
  loadActivePopularOverridesMap,
  putAdminPopularOverride,
} from '../workers/r2-storage/src/popularOverridesDb';
import { computeWeeklyPopularBookIds } from '../workers/r2-storage/src/weeklyPopular';
import { createMockD1Database } from './helpers/mockD1';

const WORKER_SCHEMA_SQL = readFileSync(
  resolve(process.cwd(), 'workers', 'r2-storage', 'schema.sql'),
  'utf8',
);
const MIGRATION_0021_SQL = readFileSync(
  resolve(process.cwd(), 'workers', 'r2-storage', 'migrations', '0021_popular_overrides.sql'),
  'utf8',
);

function makeOwnerAuth(): AuthContext {
  return {
    role: 'owner',
    userId: 'owner',
    expiresAt: Date.now() + 86_400_000,
    tokenSignature: 'sig-owner',
  };
}

function makeGuestAuth(userId = '999888777666555444'): AuthContext {
  return {
    role: 'guest',
    userId,
    expiresAt: Date.now() + 86_400_000,
    tokenSignature: 'sig-guest',
    sessionId: 'sess-guest-popular-test',
    discordUsername: 'reader_guest',
    discordRoles: [],
    rolesSyncedAt: Date.now(),
  };
}

function makeTestEnv(mockDb: ReturnType<typeof createMockD1Database>): Env {
  return {
    DB: mockDb,
    BOOKS_BUCKET: {
      get: async () => null,
      delete: async () => undefined,
    } as unknown as R2Bucket,
    APP_ORIGINS: 'https://ofu.lol',
    PUBLIC_APP_URL: 'https://ofu.lol',
    ACCESS_PASSCODE: 'secret-owner-pass-2026',
    AUTH_SECRET: 'hmac-signing-secret-2026',
  } as unknown as Env;
}

function seedBook(
  db: ReturnType<typeof createMockD1Database>,
  id: string,
  title: string,
  createdAtIso: string,
): void {
  db.raw.exec(`
    INSERT INTO books (id, title, author, shelf, cover_color, file_key, file_type, file_size, cover_size, created_at)
    VALUES ('${id}', '${title.replace(/'/g, "''")}', 'Author', 'Shelf A', '#222222', 'books/${id}.epub', 'epub', 1024, 0, '${createdAtIso}');
  `);
}

describe('Admin popular_overrides (Kiểu A — Pin Thịnh hành tuần này)', () => {
  it('places pinned books first by sort_order ASC, updated_at DESC, followed by natural reading order without duplicates', async () => {
    const db = createMockD1Database(WORKER_SCHEMA_SQL);
    const t0 = 1_765_500_000_000;
    seedBook(db, 'book_000001', 'Vol 1', '2026-12-01T00:00:00.000Z');
    seedBook(db, 'book_000002', 'Vol 2', '2026-12-02T00:00:00.000Z');
    seedBook(db, 'book_000003', 'Vol 3', '2026-12-03T00:00:00.000Z');
    seedBook(db, 'book_000004', 'Vol 4', '2026-12-04T00:00:00.000Z');

    // book_000003 có lượt đọc gần đây nhất trong 7 ngày -> đứng đầu tự nhiên
    db.raw.exec(`
      INSERT INTO reading_progress (book_id, chapter_id, chapter_index, scroll_ratio, scroll_top, completed, updated_at)
      VALUES ('book_000003', 'ch-1', 2, 0.5, 100, 1, ${t0 - 60_000});
    `);

    // Ghim book_000002 ở slot #2, rồi ghim book_000001 ở slot #1
    await putAdminPopularOverride(db, 'book_000002', { durationDays: 7, sortOrder: 2 }, t0);
    const pinRes = await putAdminPopularOverride(
      db,
      'book_000001',
      { durationDays: 14, sortOrder: 1 },
      t0 + 1000,
    );

    assert.equal(pinRes.ok, true);
    assert.deepEqual(pinRes.weeklyPopular, [
      'book_000001',
      'book_000002',
      'book_000003',
      'book_000004',
    ]);

    // Ghim thêm book_000004 cũng ở slot #1 với updated_at mới hơn -> đứng trước book_000001
    const tieRes = await putAdminPopularOverride(
      db,
      'book_000004',
      { durationDays: null, sortOrder: 1 },
      t0 + 2000,
    );
    assert.deepEqual(tieRes.weeklyPopular, [
      'book_000004',
      'book_000001',
      'book_000002',
      'book_000003',
    ]);
    assert.equal(tieRes.override.expiresAt, null);

    // Không có phần tử trùng lặp kể cả khi sách đang đọc nhiều nhất cũng được ghim
    const pinnedReadRes = await putAdminPopularOverride(
      db,
      'book_000003',
      { durationDays: 30, sortOrder: 1 },
      t0 + 3000,
    );
    assert.equal(new Set(pinnedReadRes.weeklyPopular).size, pinnedReadRes.weeklyPopular.length);
    assert.equal(pinnedReadRes.weeklyPopular[0], 'book_000003');
  });

  it('auto-expires pins past expires_at and supports immediate manual unpin', async () => {
    const db = createMockD1Database(WORKER_SCHEMA_SQL);
    const t0 = 1_765_500_000_000;
    seedBook(db, 'book_exp_001', 'Pinned 7d', '2026-12-01T00:00:00.000Z');
    seedBook(db, 'book_exp_002', 'Pinned Forever', '2026-12-02T00:00:00.000Z');
    seedBook(db, 'book_exp_003', 'Natural Hot', '2026-12-03T00:00:00.000Z');

    await putAdminPopularOverride(db, 'book_exp_001', { durationDays: 7, sortOrder: 1 }, t0);
    await putAdminPopularOverride(db, 'book_exp_002', { durationDays: null, sortOrder: 2 }, t0 + 100);

    const after8Days = t0 + 8 * 86_400_000;
    const booksOrdered = [
      { id: 'book_exp_003' },
      { id: 'book_exp_002' },
      { id: 'book_exp_001' },
    ];
    const ranked = await computeWeeklyPopularBookIds(db, booksOrdered, 10, after8Days);
    assert.deepEqual(ranked, ['book_exp_002', 'book_exp_003', 'book_exp_001']);

    const activeMap = await loadActivePopularOverridesMap(db, undefined, after8Days);
    assert.equal(activeMap.book_exp_001, undefined);
    assert.ok(activeMap.book_exp_002);

    // Bỏ ghim tay book_exp_002 -> trở về xếp hạng tự nhiên và dọn luôn bản ghi đã hết hạn
    const delRes = await deleteAdminPopularOverride(db, 'book_exp_002', after8Days);
    assert.deepEqual(delRes.popularOverrides, {});
    assert.deepEqual(delRes.weeklyPopular, ['book_exp_003', 'book_exp_002', 'book_exp_001']);
  });

  it('enforces max 10 active pins and validates inputs', async () => {
    const db = createMockD1Database(WORKER_SCHEMA_SQL);
    const t0 = 1_765_500_000_000;
    for (let i = 1; i <= 11; i++) {
      const id = `book_cap_${String(i).padStart(2, '0')}`;
      seedBook(db, id, `Book ${i}`, `2026-12-${String(i).padStart(2, '0')}T00:00:00.000Z`);
    }

    for (let i = 1; i <= 10; i++) {
      const id = `book_cap_${String(i).padStart(2, '0')}`;
      await putAdminPopularOverride(db, id, { durationDays: 7, sortOrder: i }, t0 + i);
    }

    // Cập nhật lại tập đã ghim (book_cap_01) vẫn hợp lệ
    const updated = await putAdminPopularOverride(
      db,
      'book_cap_01',
      { durationDays: 30, sortOrder: 1 },
      t0 + 20,
    );
    assert.equal(Object.keys(updated.popularOverrides).length, 10);

    // Ghim tập thứ 11 phải báo lỗi 400
    await assert.rejects(
      () => putAdminPopularOverride(db, 'book_cap_11', { durationDays: 7, sortOrder: 1 }, t0 + 30),
      /tối đa 10 tập ghim/i,
    );

    // Validate durationDays, sortOrder và bookId không tồn tại
    await assert.rejects(
      () => putAdminPopularOverride(db, 'book_cap_01', { durationDays: 99, sortOrder: 1 }, t0 + 30),
      /7, 14, 30 ngày/i,
    );
    await assert.rejects(
      () => putAdminPopularOverride(db, 'book_cap_01', { durationDays: 7, sortOrder: 11 }, t0 + 30),
      /từ 1 đến 10/i,
    );
    await assert.rejects(
      () => putAdminPopularOverride(db, 'book_not_exist', { durationDays: 7, sortOrder: 1 }, t0 + 30),
      /Không tìm thấy tập sách/i,
    );
  });

  it('exposes popularOverrides in listBooksAndProgress only to owner, hides from guest, and cleans up on book delete', async () => {
    const db = createMockD1Database(WORKER_SCHEMA_SQL);
    const env = makeTestEnv(db);
    const now = Date.now();
    seedBook(db, 'book_vis_001', 'Older Pinned', '2026-12-01T00:00:00.000Z');
    seedBook(db, 'book_vis_002', 'Newer Normal', '2026-12-10T00:00:00.000Z');

    await putAdminPopularOverride(db, 'book_vis_001', { durationDays: 14, sortOrder: 1 }, now);

    const ownerPayload = await listBooksAndProgress(env, makeOwnerAuth());
    assert.equal(ownerPayload.weeklyPopular[0], 'book_vis_001');
    assert.ok('popularOverrides' in ownerPayload);
    assert.equal(ownerPayload.popularOverrides?.book_vis_001?.sortOrder, 1);

    const guestPayload = await listBooksAndProgress(env, makeGuestAuth());
    assert.equal(guestPayload.weeklyPopular[0], 'book_vis_001');
    assert.equal('popularOverrides' in guestPayload, false);

    // Xoá sách tự dọn popular_overrides
    await deleteSingleBook(env, 'book_vis_001');
    const afterDelete = await loadActivePopularOverridesMap(db, undefined, now + 1000);
    assert.deepEqual(afterDelete, {});
  });

  it('applies migration 0021 cleanly on a pre-0021 database', async () => {
    const pre0021Schema = WORKER_SCHEMA_SQL.replace(
      /CREATE TABLE IF NOT EXISTS popular_overrides[\s\S]*?\);/g,
      '',
    ).replace(/CREATE INDEX IF NOT EXISTS idx_popular_overrides_order[\s\S]*?;/g, '');
    const db = createMockD1Database(pre0021Schema);
    seedBook(db, 'book_mig_001', 'Migration Test', '2026-12-10T00:00:00.000Z');

    // Trước khi chạy migration, computeWeeklyPopularBookIds vẫn fallback an toàn không throw
    const before = await computeWeeklyPopularBookIds(db, [{ id: 'book_mig_001' }], 10);
    assert.deepEqual(before, ['book_mig_001']);

    // Chạy migration 0021 và xác nhận ghim hoạt động
    db.raw.exec(MIGRATION_0021_SQL);
    const res = await putAdminPopularOverride(
      db,
      'book_mig_001',
      { durationDays: 7, sortOrder: 1 },
      Date.now(),
    );
    assert.equal(res.ok, true);
    assert.equal(res.popularOverrides.book_mig_001?.sortOrder, 1);
  });
});
