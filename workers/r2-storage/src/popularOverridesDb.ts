import { HttpError } from './auth';
import { computeWeeklyPopularBookIds } from './weeklyPopular';

const DAY_MS = 24 * 60 * 60 * 1000;
const POPULAR_PIN_MAX_ACTIVE = 10;
const POPULAR_PIN_VALID_DAYS = new Set([7, 14, 30]);
const BOOK_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;
const CLEANUP_CHUNK_SIZE = 50;

const ensuredPopularTables = new WeakSet<D1Database>();

export interface PopularOverrideRow {
  book_id: string;
  sort_order: number;
  expires_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface PopularOverrideDto {
  sortOrder: number;
  expiresAt: number | null;
  updatedAt: number;
}

function normalizeBookId(rawBookId: string): string {
  let decoded = rawBookId;
  try {
    decoded = decodeURIComponent(rawBookId);
  } catch {
    decoded = rawBookId;
  }
  const trimmed = decoded.trim();
  if (!BOOK_ID_REGEX.test(trimmed)) {
    throw new HttpError('ID sách không hợp lệ.', 400);
  }
  return trimmed;
}

export async function ensurePopularOverridesTable(db: D1Database): Promise<void> {
  if (ensuredPopularTables.has(db)) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS popular_overrides (
        book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 1,
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_popular_overrides_order ON popular_overrides(sort_order ASC, updated_at DESC)',
    ),
  ]);
  ensuredPopularTables.add(db);
}

export async function loadActivePopularOverrides(
  db: D1Database,
  now = Date.now(),
): Promise<PopularOverrideRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT book_id, sort_order, expires_at, created_at, updated_at
         FROM popular_overrides
         WHERE expires_at IS NULL OR expires_at > ?
         ORDER BY sort_order ASC, updated_at DESC`,
      )
      .bind(now)
      .all<PopularOverrideRow>();
    return res.results || [];
  } catch {
    return [];
  }
}

export async function loadActivePopularOverridesMap(
  db: D1Database,
  validBookIds?: ReadonlySet<string>,
  now = Date.now(),
): Promise<Record<string, PopularOverrideDto>> {
  const rows = await loadActivePopularOverrides(db, now);
  const map: Record<string, PopularOverrideDto> = {};
  for (const row of rows) {
    if (validBookIds && !validBookIds.has(row.book_id)) continue;
    map[row.book_id] = {
      sortOrder: Number(row.sort_order) || 1,
      expiresAt: typeof row.expires_at === 'number' ? row.expires_at : null,
      updatedAt: Number(row.updated_at) || 0,
    };
  }
  return map;
}

function parsePopularOverrideBody(rawBody: unknown): {
  durationDays: 7 | 14 | 30 | null;
  sortOrder: number;
} {
  if (rawBody !== null && rawBody !== undefined && typeof rawBody !== 'object') {
    throw new HttpError('Dữ liệu cấu hình ghim không hợp lệ.', 400);
  }
  const body = (rawBody ?? {}) as { durationDays?: unknown; sortOrder?: unknown };

  let durationDays: 7 | 14 | 30 | null = 7;
  if (body.durationDays === null) {
    durationDays = null;
  } else if (body.durationDays !== undefined) {
    if (typeof body.durationDays !== 'number' || !POPULAR_PIN_VALID_DAYS.has(body.durationDays)) {
      throw new HttpError('Thời hạn ghim chỉ hỗ trợ 7, 14, 30 ngày hoặc không hết hạn.', 400);
    }
    durationDays = body.durationDays as 7 | 14 | 30;
  }

  let sortOrder = 1;
  if (body.sortOrder !== undefined) {
    if (
      typeof body.sortOrder !== 'number' ||
      !Number.isInteger(body.sortOrder) ||
      body.sortOrder < 1 ||
      body.sortOrder > POPULAR_PIN_MAX_ACTIVE
    ) {
      throw new HttpError('Vị trí ưu tiên ghim phải là số nguyên từ 1 đến 10.', 400);
    }
    sortOrder = body.sortOrder;
  }

  return { durationDays, sortOrder };
}

async function computeUpdatedPopularState(db: D1Database, now: number) {
  const booksRes = await db
    .prepare('SELECT id FROM books ORDER BY created_at DESC')
    .all<{ id: string }>();
  const booksOrdered = booksRes.results || [];
  const validIds = new Set(booksOrdered.map((b) => b.id));
  const [popularOverrides, weeklyPopular] = await Promise.all([
    loadActivePopularOverridesMap(db, validIds, now),
    computeWeeklyPopularBookIds(db, booksOrdered, POPULAR_PIN_MAX_ACTIVE, now),
  ]);
  return { popularOverrides, weeklyPopular };
}

export async function putAdminPopularOverride(
  db: D1Database,
  rawBookId: string,
  rawBody: unknown,
  now = Date.now(),
) {
  const bookId = normalizeBookId(rawBookId);
  const { durationDays, sortOrder } = parsePopularOverrideBody(rawBody);

  const existingBook = await db
    .prepare('SELECT id FROM books WHERE id = ?')
    .bind(bookId)
    .first<{ id: string }>();
  if (!existingBook) {
    throw new HttpError('Không tìm thấy tập sách cần ghim.', 404);
  }

  await ensurePopularOverridesTable(db);
  await db
    .prepare('DELETE FROM popular_overrides WHERE expires_at IS NOT NULL AND expires_at <= ?')
    .bind(now)
    .run();

  const activeRows = await loadActivePopularOverrides(db, now);
  const alreadyPinned = activeRows.some((row) => row.book_id === bookId);
  if (!alreadyPinned && activeRows.length >= POPULAR_PIN_MAX_ACTIVE) {
    throw new HttpError(
      `Đã đạt tối đa ${POPULAR_PIN_MAX_ACTIVE} tập ghim Thịnh hành cùng lúc. Hãy bỏ ghim bớt trước khi ghim tập mới.`,
      400,
    );
  }

  const expiresAt = durationDays === null ? null : now + durationDays * DAY_MS;
  await db
    .prepare(
      `INSERT INTO popular_overrides (book_id, sort_order, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(book_id) DO UPDATE SET
         sort_order = excluded.sort_order,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
    )
    .bind(bookId, sortOrder, expiresAt, now, now)
    .run();

  const { popularOverrides, weeklyPopular } = await computeUpdatedPopularState(db, now);
  const override: PopularOverrideDto = popularOverrides[bookId] ?? {
    sortOrder,
    expiresAt,
    updatedAt: now,
  };
  return { ok: true, bookId, override, popularOverrides, weeklyPopular };
}

export async function deleteAdminPopularOverride(
  db: D1Database,
  rawBookId: string,
  now = Date.now(),
) {
  const bookId = normalizeBookId(rawBookId);
  await ensurePopularOverridesTable(db);
  await db
    .prepare(
      'DELETE FROM popular_overrides WHERE book_id = ? OR (expires_at IS NOT NULL AND expires_at <= ?)',
    )
    .bind(bookId, now)
    .run();

  const { popularOverrides, weeklyPopular } = await computeUpdatedPopularState(db, now);
  return { ok: true, bookId, popularOverrides, weeklyPopular };
}

export async function cleanupPopularOverridesForBooks(
  db: D1Database,
  bookIds: readonly string[],
): Promise<void> {
  const cleanIds = Array.from(new Set(bookIds.filter((id) => BOOK_ID_REGEX.test(id))));
  if (cleanIds.length === 0) return;
  for (let i = 0; i < cleanIds.length; i += CLEANUP_CHUNK_SIZE) {
    const chunk = cleanIds.slice(i, i + CLEANUP_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    await db
      .prepare(`DELETE FROM popular_overrides WHERE book_id IN (${placeholders})`)
      .bind(...chunk)
      .run()
      .catch(() => undefined);
  }
}
