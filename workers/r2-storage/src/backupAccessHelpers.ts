import { HttpError } from './auth';
import { toCanonicalChapterKey } from './bookChapterAccessDb';
import { MAX_SHELF_NAME_LENGTH, isValidId } from './booksDb';
import { toShelfAccessKey } from './shelfAccessDb';

const DISCORD_SNOWFLAKE_RE = /^\d{5,32}$/;
const MAX_ACCESS_RULES = 5_000;
const MAX_GRANTS_PER_RULE = 500;
const MAX_ROLES_PER_RULE = 50;
const MERGE_IN_DELETE_CHUNK = 50;
const REVERSE_PAIR_DELETE_CHUNK = 30;

export interface BackupGrantUser {
  discordUserId: string;
  label: string | null;
  createdAt: number;
}

export interface BackupGrantRole {
  roleId: string;
  roleName: string | null;
  createdAt: number;
}

export interface BackupShelfAccessRule {
  shelfKey: string;
  mode: 'public' | 'restricted';
  updatedAt: number;
  grants: BackupGrantUser[];
  roleGrants?: BackupGrantRole[];
}

export interface BackupBookAccessRule {
  bookId: string;
  mode: 'public' | 'restricted';
  updatedAt: number;
  grants: BackupGrantUser[];
  roleGrants?: BackupGrantRole[];
}

export interface BackupChapterAccessRule {
  bookId: string;
  chapterKey: string;
  inheritParent?: boolean;
  updatedAt: number;
  grants: BackupGrantUser[];
  roleGrants?: BackupGrantRole[];
}

function asObject(value: unknown, errorMessage: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(errorMessage, 400);
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, fieldName: string, maxLen: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new HttpError(`Trường "${fieldName}" phải là mảng hợp lệ.`, 400);
  }
  if (value.length > maxLen) {
    throw new HttpError(`Trường "${fieldName}" vượt quá giới hạn ${maxLen} bản ghi.`, 400);
  }
  return value;
}

function clampTimestamp(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function cleanOptionalText(raw: unknown, maxLen: number): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new HttpError('Trường văn bản trong bản sao lưu không hợp lệ.', 400);
  }
  const trimmed = raw.normalize('NFC').trim().slice(0, maxLen).trim();
  return trimmed || null;
}

function validateGrantsList(raw: unknown, fallbackNow: number): BackupGrantUser[] {
  const arr = asArray(raw, 'grants', MAX_GRANTS_PER_RULE);
  const byUser = new Map<string, BackupGrantUser>();
  for (const entry of arr) {
    const obj = asObject(entry, 'Bản ghi thành viên phân quyền không hợp lệ.');
    const uid = typeof obj.discordUserId === 'string' ? obj.discordUserId.trim() : '';
    if (!DISCORD_SNOWFLAKE_RE.test(uid)) {
      throw new HttpError(
        `Discord User ID "${uid || '(trống)'}" trong bản sao lưu không hợp lệ.`,
        400,
      );
    }
    byUser.set(uid, {
      discordUserId: uid,
      label: cleanOptionalText(obj.label, 80),
      createdAt: clampTimestamp(obj.createdAt, fallbackNow),
    });
  }
  return Array.from(byUser.values());
}

function validateRoleGrantsList(raw: unknown, fallbackNow: number): BackupGrantRole[] {
  const arr = asArray(raw, 'roleGrants', MAX_ROLES_PER_RULE);
  const byRole = new Map<string, BackupGrantRole>();
  for (const entry of arr) {
    const obj = asObject(entry, 'Bản ghi role phân quyền không hợp lệ.');
    const roleId = typeof obj.roleId === 'string' ? obj.roleId.trim() : '';
    if (!DISCORD_SNOWFLAKE_RE.test(roleId)) {
      throw new HttpError(
        `Discord Role ID "${roleId || '(trống)'}" trong bản sao lưu không hợp lệ.`,
        400,
      );
    }
    byRole.set(roleId, {
      roleId,
      roleName: cleanOptionalText(obj.roleName, 80),
      createdAt: clampTimestamp(obj.createdAt, fallbackNow),
    });
  }
  return Array.from(byRole.values());
}

export function validateBackupAccessRules(
  rawAccessRules: unknown,
  nowMs: number,
): {
  shelves: BackupShelfAccessRule[];
  books: BackupBookAccessRule[];
  chapters: BackupChapterAccessRule[];
} {
  const accessObj =
    rawAccessRules !== undefined
      ? asObject(rawAccessRules, 'Trường data.accessRules không hợp lệ.')
      : {};

  const shelfAccessMap = new Map<string, BackupShelfAccessRule>();
  for (const item of asArray(accessObj.shelves, 'data.accessRules.shelves', MAX_ACCESS_RULES)) {
    const obj = asObject(item, 'Luật phân quyền bộ không hợp lệ.');
    const rawKey = typeof obj.shelfKey === 'string' ? obj.shelfKey.normalize('NFC').trim() : '';
    const mode = obj.mode;
    if (!rawKey || rawKey.length > MAX_SHELF_NAME_LENGTH || (mode !== 'public' && mode !== 'restricted')) {
      throw new HttpError('Luật phân quyền bộ trong accessRules.shelves không hợp lệ.', 400);
    }
    const shelfKey = toShelfAccessKey(rawKey);
    shelfAccessMap.set(shelfKey, {
      shelfKey,
      mode,
      updatedAt: clampTimestamp(obj.updatedAt, nowMs),
      grants: mode === 'restricted' ? validateGrantsList(obj.grants, nowMs) : [],
      roleGrants: mode === 'restricted' ? validateRoleGrantsList(obj.roleGrants, nowMs) : [],
    });
  }

  const bookAccessMap = new Map<string, BackupBookAccessRule>();
  for (const item of asArray(accessObj.books, 'data.accessRules.books', MAX_ACCESS_RULES)) {
    const obj = asObject(item, 'Luật phân quyền tập không hợp lệ.');
    const bookId = typeof obj.bookId === 'string' ? obj.bookId.trim() : '';
    const mode = obj.mode;
    if (!isValidId(bookId) || (mode !== 'public' && mode !== 'restricted')) {
      throw new HttpError('Luật phân quyền tập trong accessRules.books không hợp lệ.', 400);
    }
    bookAccessMap.set(bookId, {
      bookId,
      mode,
      updatedAt: clampTimestamp(obj.updatedAt, nowMs),
      grants: mode === 'restricted' ? validateGrantsList(obj.grants, nowMs) : [],
      roleGrants: mode === 'restricted' ? validateRoleGrantsList(obj.roleGrants, nowMs) : [],
    });
  }

  const chapterAccessMap = new Map<string, BackupChapterAccessRule>();
  for (const item of asArray(accessObj.chapters, 'data.accessRules.chapters', MAX_ACCESS_RULES)) {
    const obj = asObject(item, 'Luật phân quyền chương không hợp lệ.');
    const bookId = typeof obj.bookId === 'string' ? obj.bookId.trim() : '';
    const chapterKey =
      typeof obj.chapterKey === 'string' ? toCanonicalChapterKey(obj.chapterKey) : '';
    if (!isValidId(bookId) || !chapterKey || chapterKey.length > 120) {
      throw new HttpError('Luật phân quyền chương trong accessRules.chapters không hợp lệ.', 400);
    }
    chapterAccessMap.set(`${bookId}\0${chapterKey}`, {
      bookId,
      chapterKey,
      inheritParent: obj.inheritParent !== false,
      updatedAt: clampTimestamp(obj.updatedAt, nowMs),
      grants: validateGrantsList(obj.grants, nowMs),
      roleGrants: validateRoleGrantsList(obj.roleGrants, nowMs),
    });
  }

  return {
    shelves: Array.from(shelfAccessMap.values()),
    books: Array.from(bookAccessMap.values()),
    chapters: Array.from(chapterAccessMap.values()),
  };
}

function pushMultiRow<T>(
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

function pushDeleteByIn(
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

function pushDeleteByPair(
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

export function appendBackupAccessRuleStatements(
  db: D1Database,
  statements: D1PreparedStatement[],
  mode: 'merge' | 'replace',
  shelfRules: readonly BackupShelfAccessRule[],
  validBookAccess: readonly BackupBookAccessRule[],
  validChapterAccess: readonly BackupChapterAccessRule[],
): void {
  if (mode === 'merge' && shelfRules.length > 0) {
    const keys = shelfRules.map((r) => r.shelfKey);
    pushDeleteByIn(db, statements, 'shelf_guest_grants', 'shelf_key', keys);
    pushDeleteByIn(db, statements, 'shelf_role_grants', 'shelf_key', keys);
  }
  pushMultiRow(
    db,
    statements,
    shelfRules,
    28,
    '(?, ?, ?)',
    (v) =>
      `INSERT INTO shelf_access_rules (shelf_key, access_mode, updated_at) VALUES ${v}
       ON CONFLICT(shelf_key) DO UPDATE SET access_mode = excluded.access_mode, updated_at = excluded.updated_at`,
    (r, p) => p.push(r.shelfKey, r.mode, r.updatedAt),
  );
  pushMultiRow(
    db,
    statements,
    shelfRules.flatMap((r) => r.grants.map((g) => ({ shelfKey: r.shelfKey, ...g }))),
    20,
    '(?, ?, ?, ?)',
    (v) => `INSERT INTO shelf_guest_grants (shelf_key, discord_user_id, granted_label, created_at) VALUES ${v}`,
    (g, p) => p.push(g.shelfKey, g.discordUserId, g.label, g.createdAt),
  );
  pushMultiRow(
    db,
    statements,
    shelfRules.flatMap((r) => (r.roleGrants ?? []).map((g) => ({ shelfKey: r.shelfKey, ...g }))),
    20,
    '(?, ?, ?, ?)',
    (v) => `INSERT INTO shelf_role_grants (shelf_key, role_id, role_name, created_at) VALUES ${v}`,
    (g, p) => p.push(g.shelfKey, g.roleId, g.roleName, g.createdAt),
  );

  if (mode === 'merge' && validBookAccess.length > 0) {
    const ids = validBookAccess.map((r) => r.bookId);
    pushDeleteByIn(db, statements, 'book_guest_grants', 'book_id', ids);
    pushDeleteByIn(db, statements, 'book_role_grants', 'book_id', ids);
  }
  pushMultiRow(
    db,
    statements,
    validBookAccess,
    28,
    '(?, ?, ?)',
    (v) =>
      `INSERT INTO book_access_rules (book_id, access_mode, updated_at) VALUES ${v}
       ON CONFLICT(book_id) DO UPDATE SET access_mode = excluded.access_mode, updated_at = excluded.updated_at`,
    (r, p) => p.push(r.bookId, r.mode, r.updatedAt),
  );
  pushMultiRow(
    db,
    statements,
    validBookAccess.flatMap((r) => r.grants.map((g) => ({ bookId: r.bookId, ...g }))),
    20,
    '(?, ?, ?, ?)',
    (v) => `INSERT INTO book_guest_grants (book_id, discord_user_id, granted_label, created_at) VALUES ${v}`,
    (g, p) => p.push(g.bookId, g.discordUserId, g.label, g.createdAt),
  );
  pushMultiRow(
    db,
    statements,
    validBookAccess.flatMap((r) => (r.roleGrants ?? []).map((g) => ({ bookId: r.bookId, ...g }))),
    20,
    '(?, ?, ?, ?)',
    (v) => `INSERT INTO book_role_grants (book_id, role_id, role_name, created_at) VALUES ${v}`,
    (g, p) => p.push(g.bookId, g.roleId, g.roleName, g.createdAt),
  );

  if (mode === 'merge' && validChapterAccess.length > 0) {
    const pairs = validChapterAccess.map((r) => [r.bookId, r.chapterKey] as const);
    pushDeleteByPair(db, statements, 'chapter_guest_grants', 'book_id', 'chapter_key', pairs);
    pushDeleteByPair(db, statements, 'chapter_role_grants', 'book_id', 'chapter_key', pairs);
  }
  pushMultiRow(
    db,
    statements,
    validChapterAccess,
    20,
    "(?, ?, 'restricted', ?, ?)",
    (v) =>
      `INSERT INTO chapter_access_rules (book_id, chapter_key, access_mode, inherit_parent, updated_at) VALUES ${v}
       ON CONFLICT(book_id, chapter_key) DO UPDATE SET inherit_parent = excluded.inherit_parent, updated_at = excluded.updated_at`,
    (r, p) => p.push(r.bookId, r.chapterKey, r.inheritParent === false ? 0 : 1, r.updatedAt),
  );
  pushMultiRow(
    db,
    statements,
    validChapterAccess.flatMap((r) =>
      r.grants.map((g) => ({ bookId: r.bookId, chapterKey: r.chapterKey, ...g })),
    ),
    16,
    '(?, ?, ?, ?, ?)',
    (v) =>
      `INSERT INTO chapter_guest_grants (book_id, chapter_key, discord_user_id, granted_label, created_at) VALUES ${v}`,
    (g, p) => p.push(g.bookId, g.chapterKey, g.discordUserId, g.label, g.createdAt),
  );
  pushMultiRow(
    db,
    statements,
    validChapterAccess.flatMap((r) =>
      (r.roleGrants ?? []).map((g) => ({ bookId: r.bookId, chapterKey: r.chapterKey, ...g })),
    ),
    16,
    '(?, ?, ?, ?, ?)',
    (v) =>
      `INSERT INTO chapter_role_grants (book_id, chapter_key, role_id, role_name, created_at) VALUES ${v}`,
    (g, p) => p.push(g.bookId, g.chapterKey, g.roleId, g.roleName, g.createdAt),
  );
}
