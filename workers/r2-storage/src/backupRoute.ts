import { HttpError } from './auth';
import { ensureAllBackupTables, exportOwnerBackup } from './backupExport';
import {
  MAX_BACKUP_JSON_BYTES,
  type OwnerBackupImportMode,
  validateOwnerBackupPayload,
} from './backupSchema';
import type { Env } from './booksDb';

export { exportOwnerBackup };

const D1_BATCH_STMT_CHUNK = 40;
export const MAX_ATOMIC_REPLACE_STATEMENTS = 500;
const REVERSE_PAIR_DELETE_CHUNK = 30; // 30 cặp * 2 = 60 params < 90
const MERGE_IN_DELETE_CHUNK = 50; // 50 params < 90

async function executeStatementsInBatches(
  db: D1Database,
  statements: D1PreparedStatement[],
): Promise<void> {
  for (let i = 0; i < statements.length; i += D1_BATCH_STMT_CHUNK) {
    const chunk = statements.slice(i, i + D1_BATCH_STMT_CHUNK);
    if (chunk.length > 0) await db.batch(chunk);
  }
}

function pushMultiRowStatements<T>(
  db: D1Database,
  statements: D1PreparedStatement[],
  items: readonly T[],
  chunkSize: number,
  rowPlaceholder: string,
  buildSql: (valuesSql: string) => string,
  appendParams: (item: T, params: unknown[]) => void,
): void {
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const valuesSql = chunk.map(() => rowPlaceholder).join(', ');
    const params: unknown[] = [];
    for (const item of chunk) appendParams(item, params);
    statements.push(db.prepare(buildSql(valuesSql)).bind(...params));
  }
}

function pushDeleteByInColumn(
  db: D1Database,
  statements: D1PreparedStatement[],
  table: string,
  column: string,
  values: readonly string[],
): void {
  for (let i = 0; i < values.length; i += MERGE_IN_DELETE_CHUNK) {
    const chunk = values.slice(i, i + MERGE_IN_DELETE_CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');
    statements.push(
      db.prepare(`DELETE FROM ${table} WHERE ${column} IN (${placeholders})`).bind(...chunk),
    );
  }
}

function pushDeleteByPairColumns(
  db: D1Database,
  statements: D1PreparedStatement[],
  table: string,
  colA: string,
  colB: string,
  pairs: ReadonlyArray<readonly [string, string]>,
): void {
  for (let i = 0; i < pairs.length; i += REVERSE_PAIR_DELETE_CHUNK) {
    const chunk = pairs.slice(i, i + REVERSE_PAIR_DELETE_CHUNK);
    const whereSql = chunk.map(() => `(${colA} = ? AND ${colB} = ?)`).join(' OR ');
    const params: unknown[] = [];
    for (const [a, b] of chunk) params.push(a, b);
    statements.push(db.prepare(`DELETE FROM ${table} WHERE ${whereSql}`).bind(...params));
  }
}

export async function importOwnerBackupData(
  env: Env,
  rawBackup: unknown,
  mode: OwnerBackupImportMode = 'merge',
) {
  const backup = validateOwnerBackupPayload(rawBackup);
  await ensureAllBackupTables(env);

  const booksRows = await env.DB.prepare('SELECT id FROM books').all<{ id: string }>();
  const existingBookIds = new Set((booksRows.results || []).map((r) => r.id));

  let skippedMissingBooks = 0;
  const keepExistingBook = <T extends { bookId: string }>(items: readonly T[]): T[] =>
    items.filter((item) => {
      if (existingBookIds.has(item.bookId)) return true;
      skippedMissingBooks += 1;
      return false;
    });

  const validProgress = keepExistingBook(backup.data.progress);
  const validBookmarks = keepExistingBook(backup.data.bookmarks);
  const validHighlights = keepExistingBook(backup.data.highlights);
  const validPtrBooks = keepExistingBook(backup.data.planToRead.books);
  const validBookAccess = keepExistingBook(backup.data.accessRules.books);
  const validChapterAccess = keepExistingBook(backup.data.accessRules.chapters);

  const db = env.DB;
  const statements: D1PreparedStatement[] = [];

  if (mode === 'replace') {
    statements.push(
      db.prepare('DELETE FROM reading_progress'),
      db.prepare("DELETE FROM book_bookmarks WHERE user_scope = 'owner'"),
      db.prepare("DELETE FROM book_highlights WHERE user_scope = 'owner'"),
      db.prepare('DELETE FROM shelf_prefs'),
      db.prepare('DELETE FROM shelf_relations'),
      db.prepare("DELETE FROM user_plan_to_read WHERE user_scope = 'owner'"),
      db.prepare("DELETE FROM user_plan_to_read_books WHERE user_scope = 'owner'"),
      db.prepare('DELETE FROM collection_shelves'),
      db.prepare('DELETE FROM custom_collections'),
      db.prepare('DELETE FROM shelf_guest_grants'),
      db.prepare('DELETE FROM shelf_access_rules'),
      db.prepare('DELETE FROM book_guest_grants'),
      db.prepare('DELETE FROM book_access_rules'),
      db.prepare('DELETE FROM chapter_guest_grants'),
      db.prepare('DELETE FROM chapter_access_rules'),
    );
  }

  // Progress (12 params/row -> 7 rows = 84 params < 90)
  pushMultiRowStatements(
    db,
    statements,
    validProgress,
    7,
    '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO reading_progress
         (book_id, chapter_id, chapter_index, chapter_title, total_chapters, scroll_ratio, scroll_top, completed, book_percent, reading_seconds, reread_count, updated_at)
       VALUES ${valuesSql}
       ON CONFLICT(book_id) DO UPDATE SET
         chapter_id = excluded.chapter_id, chapter_index = excluded.chapter_index,
         chapter_title = excluded.chapter_title, total_chapters = excluded.total_chapters,
         scroll_ratio = excluded.scroll_ratio, scroll_top = excluded.scroll_top,
         completed = excluded.completed, book_percent = excluded.book_percent,
         reading_seconds = excluded.reading_seconds, reread_count = excluded.reread_count,
         updated_at = excluded.updated_at`,
    (p, params) =>
      params.push(
        p.bookId,
        p.chapterId,
        p.chapterIndex,
        p.chapterTitle,
        p.totalChapters,
        p.scrollRatio,
        p.scrollTop,
        p.completed ? 1 : 0,
        p.bookPercent,
        p.readingSeconds,
        p.rereadCount,
        p.updatedAt,
      ),
  );

  // Bookmarks (9 params + 'owner' -> 8 rows = 72 params)
  pushMultiRowStatements(
    db,
    statements,
    validBookmarks,
    8,
    "(?, 'owner', ?, ?, ?, ?, ?, ?, ?, ?)",
    (valuesSql) =>
      `INSERT INTO book_bookmarks
         (id, user_scope, book_id, chapter_id, chapter_index, chapter_title, scroll_ratio, label, note, created_at)
       VALUES ${valuesSql}
       ON CONFLICT(id) DO UPDATE SET
         chapter_id = excluded.chapter_id, chapter_index = excluded.chapter_index,
         chapter_title = excluded.chapter_title, scroll_ratio = excluded.scroll_ratio,
         label = excluded.label, note = excluded.note, created_at = excluded.created_at
       WHERE book_bookmarks.user_scope = 'owner'`,
    (b, params) =>
      params.push(
        b.id,
        b.bookId,
        b.chapterId,
        b.chapterIndex,
        b.chapterTitle,
        b.scrollRatio,
        b.label,
        b.note,
        b.createdAt,
      ),
  );

  // Highlights (10 params + 'owner' -> 8 rows = 80 params)
  pushMultiRowStatements(
    db,
    statements,
    validHighlights,
    8,
    "(?, 'owner', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    (valuesSql) =>
      `INSERT INTO book_highlights
         (id, user_scope, book_id, chapter_id, chapter_index, chapter_title, quote_text, note, color, locator_json, created_at)
       VALUES ${valuesSql}
       ON CONFLICT(id) DO UPDATE SET
         chapter_id = excluded.chapter_id, chapter_index = excluded.chapter_index,
         chapter_title = excluded.chapter_title, quote_text = excluded.quote_text,
         note = excluded.note, color = excluded.color, locator_json = excluded.locator_json
       WHERE book_highlights.user_scope = 'owner'`,
    (h, params) =>
      params.push(
        h.id,
        h.bookId,
        h.chapterId,
        h.chapterIndex,
        h.chapterTitle,
        h.quoteText,
        h.note,
        h.color,
        h.locatorJson,
        h.createdAt,
      ),
  );

  // Shelf Prefs (6 params/row -> 14 rows = 84 params)
  pushMultiRowStatements(
    db,
    statements,
    backup.data.shelfPrefs,
    14,
    '(?, ?, ?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO shelf_prefs (shelf_key, cover_book_id, is_favorite, tags_json, alt_titles_json, updated_at)
       VALUES ${valuesSql}
       ON CONFLICT(shelf_key) DO UPDATE SET
         cover_book_id = excluded.cover_book_id, is_favorite = excluded.is_favorite,
         tags_json = excluded.tags_json, alt_titles_json = excluded.alt_titles_json,
         updated_at = excluded.updated_at`,
    (pref, params) => {
      const safeCoverId =
        pref.coverBookId && existingBookIds.has(pref.coverBookId) ? pref.coverBookId : null;
      params.push(
        pref.shelfKey,
        safeCoverId,
        pref.isFavorite ? 1 : 0,
        pref.tags.length > 0 ? JSON.stringify(pref.tags) : null,
        pref.altTitles.length > 0 ? JSON.stringify(pref.altTitles) : null,
        pref.updatedAt,
      );
    },
  );

  // Shelf Relations: merge xoá cạnh ngược (target, source) trước khi chèn (Lỗi #37)
  if (mode === 'merge' && backup.data.shelfRelations.length > 0) {
    pushDeleteByPairColumns(
      db,
      statements,
      'shelf_relations',
      'source_shelf_key',
      'target_shelf_key',
      backup.data.shelfRelations.map((rel) => [rel.targetShelfKey, rel.sourceShelfKey] as const),
    );
  }
  pushMultiRowStatements(
    db,
    statements,
    backup.data.shelfRelations,
    20,
    '(?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO shelf_relations (source_shelf_key, target_shelf_key, relation_type, created_at)
       VALUES ${valuesSql}
       ON CONFLICT(source_shelf_key, target_shelf_key) DO UPDATE SET
         relation_type = excluded.relation_type, created_at = excluded.created_at`,
    (rel, params) =>
      params.push(rel.sourceShelfKey, rel.targetShelfKey, rel.relationType, rel.createdAt),
  );

  // Plan to Read (2 params + 'owner' -> 30 rows = 60 params)
  pushMultiRowStatements(
    db,
    statements,
    backup.data.planToRead.shelves,
    30,
    "('owner', ?, ?)",
    (valuesSql) =>
      `INSERT INTO user_plan_to_read (user_scope, shelf_key, created_at)
       VALUES ${valuesSql}
       ON CONFLICT(user_scope, shelf_key) DO UPDATE SET created_at = excluded.created_at`,
    (item, params) => params.push(item.shelfKey, item.createdAt),
  );
  pushMultiRowStatements(
    db,
    statements,
    validPtrBooks,
    30,
    "('owner', ?, ?)",
    (valuesSql) =>
      `INSERT INTO user_plan_to_read_books (user_scope, book_id, created_at)
       VALUES ${valuesSql}
       ON CONFLICT(user_scope, book_id) DO UPDATE SET created_at = excluded.created_at`,
    (item, params) => params.push(item.bookId, item.createdAt),
  );

  // Custom Collections (multi-row: 6 params/row -> 14 rows = 84 params) + collection_shelves (3 params -> 28 rows = 84)
  pushMultiRowStatements(
    db,
    statements,
    backup.data.collections,
    14,
    '(?, ?, ?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO custom_collections (id, name, description, sort_order, created_at, updated_at)
       VALUES ${valuesSql}
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, description = excluded.description,
         sort_order = excluded.sort_order, updated_at = excluded.updated_at`,
    (col, params) =>
      params.push(col.id, col.name, col.description, col.sortOrder, col.createdAt, col.updatedAt),
  );
  if (mode === 'merge' && backup.data.collections.length > 0) {
    pushDeleteByInColumn(
      db,
      statements,
      'collection_shelves',
      'collection_id',
      backup.data.collections.map((col) => col.id),
    );
  }
  const flatCollectionShelves = backup.data.collections.flatMap((col) =>
    col.shelfKeys.map((shelfKey, sortOrder) => ({ collectionId: col.id, shelfKey, sortOrder })),
  );
  pushMultiRowStatements(
    db,
    statements,
    flatCollectionShelves,
    28,
    '(?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO collection_shelves (collection_id, shelf_key, sort_order) VALUES ${valuesSql}`,
    (row, params) => params.push(row.collectionId, row.shelfKey, row.sortOrder),
  );

  // Shelf Access Rules (3 params -> 28 rows = 84) + grants (4 params -> 20 rows = 80)
  const shelfRules = backup.data.accessRules.shelves;
  if (mode === 'merge' && shelfRules.length > 0) {
    pushDeleteByInColumn(
      db,
      statements,
      'shelf_guest_grants',
      'shelf_key',
      shelfRules.map((r) => r.shelfKey),
    );
  }
  pushMultiRowStatements(
    db,
    statements,
    shelfRules,
    28,
    '(?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO shelf_access_rules (shelf_key, access_mode, updated_at)
       VALUES ${valuesSql}
       ON CONFLICT(shelf_key) DO UPDATE SET
         access_mode = excluded.access_mode, updated_at = excluded.updated_at`,
    (rule, params) => params.push(rule.shelfKey, rule.mode, rule.updatedAt),
  );
  const flatShelfGrants = shelfRules.flatMap((rule) =>
    rule.grants.map((g) => ({ shelfKey: rule.shelfKey, ...g })),
  );
  pushMultiRowStatements(
    db,
    statements,
    flatShelfGrants,
    20,
    '(?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO shelf_guest_grants (shelf_key, discord_user_id, granted_label, created_at) VALUES ${valuesSql}`,
    (g, params) => params.push(g.shelfKey, g.discordUserId, g.label, g.createdAt),
  );

  // Book Access Rules (3 params -> 28 rows = 84) + grants (4 params -> 20 rows = 80)
  if (mode === 'merge' && validBookAccess.length > 0) {
    pushDeleteByInColumn(
      db,
      statements,
      'book_guest_grants',
      'book_id',
      validBookAccess.map((r) => r.bookId),
    );
  }
  pushMultiRowStatements(
    db,
    statements,
    validBookAccess,
    28,
    '(?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO book_access_rules (book_id, access_mode, updated_at)
       VALUES ${valuesSql}
       ON CONFLICT(book_id) DO UPDATE SET
         access_mode = excluded.access_mode, updated_at = excluded.updated_at`,
    (rule, params) => params.push(rule.bookId, rule.mode, rule.updatedAt),
  );
  const flatBookGrants = validBookAccess.flatMap((rule) =>
    rule.grants.map((g) => ({ bookId: rule.bookId, ...g })),
  );
  pushMultiRowStatements(
    db,
    statements,
    flatBookGrants,
    20,
    '(?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO book_guest_grants (book_id, discord_user_id, granted_label, created_at) VALUES ${valuesSql}`,
    (g, params) => params.push(g.bookId, g.discordUserId, g.label, g.createdAt),
  );

  // Chapter Access Rules (3 params + 'restricted' -> 28 rows = 84) + grants (5 params -> 16 rows = 80)
  if (mode === 'merge' && validChapterAccess.length > 0) {
    pushDeleteByPairColumns(
      db,
      statements,
      'chapter_guest_grants',
      'book_id',
      'chapter_key',
      validChapterAccess.map((r) => [r.bookId, r.chapterKey] as const),
    );
  }
  pushMultiRowStatements(
    db,
    statements,
    validChapterAccess,
    28,
    "(?, ?, 'restricted', ?)",
    (valuesSql) =>
      `INSERT INTO chapter_access_rules (book_id, chapter_key, access_mode, updated_at)
       VALUES ${valuesSql}
       ON CONFLICT(book_id, chapter_key) DO UPDATE SET updated_at = excluded.updated_at`,
    (rule, params) => params.push(rule.bookId, rule.chapterKey, rule.updatedAt),
  );
  const flatChapterGrants = validChapterAccess.flatMap((rule) =>
    rule.grants.map((g) => ({ bookId: rule.bookId, chapterKey: rule.chapterKey, ...g })),
  );
  pushMultiRowStatements(
    db,
    statements,
    flatChapterGrants,
    16,
    '(?, ?, ?, ?, ?)',
    (valuesSql) =>
      `INSERT INTO chapter_guest_grants (book_id, chapter_key, discord_user_id, granted_label, created_at) VALUES ${valuesSql}`,
    (g, params) => params.push(g.bookId, g.chapterKey, g.discordUserId, g.label, g.createdAt),
  );

  // QĐ-2 = 2A (D-047, Lỗi #1): chế độ replace PHẢI chạy nguyên tử trong đúng 1 lệnh db.batch()
  if (mode === 'replace') {
    if (statements.length > MAX_ATOMIC_REPLACE_STATEMENTS) {
      throw new HttpError(
        `Bản sao lưu vượt ngưỡng khôi phục nguyên tử chế độ Ghi đè toàn bộ (${statements.length} > ${MAX_ATOMIC_REPLACE_STATEMENTS} lệnh SQL). Không có dữ liệu nào bị thay đổi — hãy dùng chế độ Gộp (Merge) hoặc thu gọn bản sao lưu.`,
        413,
      );
    }
    if (statements.length > 0) {
      await db.batch(statements);
    }
  } else {
    await executeStatementsInBatches(db, statements);
  }

  return {
    ok: true,
    mode,
    skippedMissingBooks,
    restored: {
      progress: validProgress.length,
      bookmarks: validBookmarks.length,
      highlights: validHighlights.length,
      shelfPrefs: backup.data.shelfPrefs.length,
      shelfRelations: backup.data.shelfRelations.length,
      planToReadShelves: backup.data.planToRead.shelves.length,
      planToReadBooks: validPtrBooks.length,
      collections: backup.data.collections.length,
      shelfAccessRules: backup.data.accessRules.shelves.length,
      bookAccessRules: validBookAccess.length,
      chapterAccessRules: validChapterAccess.length,
    },
  };
}

export async function handleImportOwnerBackupRequest(env: Env, request: Request) {
  const declaredLen = Number(request.headers.get('Content-Length') || 0);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BACKUP_JSON_BYTES) {
    throw new HttpError('Tệp sao lưu JSON vượt giới hạn tối đa 5 MB.', 413);
  }
  const rawText = await request.text();
  if (
    rawText.length === 0 ||
    new TextEncoder().encode(rawText).byteLength > MAX_BACKUP_JSON_BYTES
  ) {
    throw new HttpError('Kích thước tệp sao lưu JSON không hợp lệ (tối đa 5 MB).', 400);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new HttpError('Không thể giải mã nội dung JSON của bản sao lưu.', 400);
  }

  const envelope =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as { mode?: unknown; backup?: unknown })
      : null;
  const mode: OwnerBackupImportMode = envelope?.mode === 'replace' ? 'replace' : 'merge';
  const payload = envelope?.backup !== undefined ? envelope.backup : parsed;
  return importOwnerBackupData(env, payload, mode);
}
