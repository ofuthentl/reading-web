import {
  type BookAccessMode,
  computeGuestLockedChapterKeys,
  resolveGuestBookLocked,
  resolveParentExplicitGrant,
  toCanonicalChapterKey,
} from './accessEval';
import { type AuthContext, HttpError } from './auth';
import { type AccessGrantRole } from './discordRoles';
import {
  type ShelfAccessGrantUser,
  ensureShelfAccessTables,
  loadShelfAccessSnapshot,
  toShelfAccessKey,
} from './shelfAccessDb';

export {
  type BookAccessMode,
  computeGuestLockedChapterKeys,
  resolveGuestBookLocked,
  resolveParentExplicitGrant,
  toCanonicalChapterKey,
};

export interface OwnerBookAccessSummary {
  mode: BookAccessMode;
  allowedCount: number;
  allowedRoleCount?: number;
  lockedChapterCount: number;
}

export interface BookAccessSnapshot {
  publicOverrideBookIds: Set<string>;
  restrictedBookIds: Set<string>;
  allowedRestrictedBookIds: Set<string>;
  ownerBookAccess: Record<string, OwnerBookAccessSummary>;
}

export interface AdminBookChapterAccessItem {
  chapterKey: string;
  title: string;
  chapterNumber: number;
  partCount: number;
  locked: boolean;
  inheritParent: boolean;
  allowedUsers: ShelfAccessGrantUser[];
  allowedRoles: AccessGrantRole[];
}

export interface AdminBookAccessDetail {
  bookId: string;
  bookTitle: string;
  shelfName: string;
  shelfKey: string;
  shelfRestricted: boolean;
  shelfAllowedCount: number;
  shelfAllowedRoleCount: number;
  hasGuestPack: boolean;
  bookRule: {
    mode: BookAccessMode;
    allowedUsers: ShelfAccessGrantUser[];
    allowedRoles: AccessGrantRole[];
  };
  chapters: AdminBookChapterAccessItem[];
}

const ensuredBookAccessDbs = new WeakSet<D1Database>();

export async function ensureBookChapterAccessTables(db: D1Database): Promise<void> {
  if (ensuredBookAccessDbs.has(db)) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS book_access_rules (
         book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
         access_mode TEXT NOT NULL CHECK (access_mode IN ('public', 'restricted')),
         updated_at INTEGER NOT NULL
       )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS book_guest_grants (
         book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
         discord_user_id TEXT NOT NULL,
         granted_label TEXT,
         created_at INTEGER NOT NULL,
         PRIMARY KEY (book_id, discord_user_id)
       )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_book_grants_user
       ON book_guest_grants(discord_user_id)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS book_role_grants (
         book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
         role_id TEXT NOT NULL,
         role_name TEXT,
         created_at INTEGER NOT NULL,
         PRIMARY KEY (book_id, role_id)
       )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_book_role_grants_role
       ON book_role_grants(role_id)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS chapter_access_rules (
         book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
         chapter_key TEXT NOT NULL,
         access_mode TEXT NOT NULL DEFAULT 'restricted' CHECK (access_mode = 'restricted'),
         inherit_parent INTEGER NOT NULL DEFAULT 1,
         updated_at INTEGER NOT NULL,
         PRIMARY KEY (book_id, chapter_key)
       )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS chapter_guest_grants (
         book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
         chapter_key TEXT NOT NULL,
         discord_user_id TEXT NOT NULL,
         granted_label TEXT,
         created_at INTEGER NOT NULL,
         PRIMARY KEY (book_id, chapter_key, discord_user_id)
       )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_chapter_grants_user
       ON chapter_guest_grants(discord_user_id)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS chapter_role_grants (
         book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
         chapter_key TEXT NOT NULL,
         role_id TEXT NOT NULL,
         role_name TEXT,
         created_at INTEGER NOT NULL,
         PRIMARY KEY (book_id, chapter_key, role_id)
       )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_chapter_role_grants_role
       ON chapter_role_grants(role_id)`,
    ),
  ]);

  const chInfo = await db.prepare('PRAGMA table_info(chapter_access_rules)').all<{ name: string }>();
  const chCols = new Set((chInfo.results || []).map((c) => c.name));
  if (!chCols.has('inherit_parent')) {
    try {
      await db
        .prepare('ALTER TABLE chapter_access_rules ADD COLUMN inherit_parent INTEGER NOT NULL DEFAULT 1')
        .run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('duplicate column')) throw err;
    }
  }
  ensuredBookAccessDbs.add(db);
}

export async function loadBookAccessSnapshot(
  db: D1Database,
  auth: AuthContext,
): Promise<BookAccessSnapshot> {
  await ensureBookChapterAccessTables(db);
  const rulesRes = await db
    .prepare('SELECT book_id, access_mode FROM book_access_rules')
    .all<{ book_id: string; access_mode: 'public' | 'restricted' }>();

  const publicOverrideBookIds = new Set<string>();
  const restrictedBookIds = new Set<string>();
  for (const row of rulesRes.results || []) {
    if (!row.book_id) continue;
    if (row.access_mode === 'public') publicOverrideBookIds.add(row.book_id);
    else if (row.access_mode === 'restricted') restrictedBookIds.add(row.book_id);
  }

  const allowedRestrictedBookIds = new Set<string>();
  const ownerBookAccess: Record<string, OwnerBookAccessSummary> = {};

  if (auth.role === 'owner') {
    const [grantCountsRes, roleCountsRes, chapterCountsRes] = await Promise.all([
      restrictedBookIds.size > 0
        ? db
            .prepare('SELECT book_id, COUNT(*) AS cnt FROM book_guest_grants GROUP BY book_id')
            .all<{ book_id: string; cnt: number }>()
        : Promise.resolve({ results: [] as Array<{ book_id: string; cnt: number }> }),
      restrictedBookIds.size > 0
        ? db
            .prepare('SELECT book_id, COUNT(*) AS cnt FROM book_role_grants GROUP BY book_id')
            .all<{ book_id: string; cnt: number }>()
        : Promise.resolve({ results: [] as Array<{ book_id: string; cnt: number }> }),
      db
        .prepare('SELECT book_id, COUNT(*) AS cnt FROM chapter_access_rules GROUP BY book_id')
        .all<{ book_id: string; cnt: number }>(),
    ]);

    const grantCountMap = new Map<string, number>();
    for (const row of grantCountsRes.results || []) {
      grantCountMap.set(row.book_id, Number(row.cnt ?? 0));
    }

    const roleCountMap = new Map<string, number>();
    for (const row of roleCountsRes.results || []) {
      roleCountMap.set(row.book_id, Number(row.cnt ?? 0));
    }

    const chapterCountMap = new Map<string, number>();
    for (const row of chapterCountsRes.results || []) {
      const cnt = Number(row.cnt ?? 0);
      if (cnt > 0) chapterCountMap.set(row.book_id, cnt);
    }

    const touchedIds = new Set<string>([
      ...publicOverrideBookIds,
      ...restrictedBookIds,
      ...chapterCountMap.keys(),
    ]);

    for (const id of touchedIds) {
      const mode: BookAccessMode = publicOverrideBookIds.has(id)
        ? 'public'
        : restrictedBookIds.has(id)
          ? 'restricted'
          : 'inherit';
      const allowedRoleCount = mode === 'restricted' ? (roleCountMap.get(id) ?? 0) : 0;
      ownerBookAccess[id] = {
        mode,
        allowedCount: mode === 'restricted' ? (grantCountMap.get(id) ?? 0) : 0,
        ...(allowedRoleCount > 0 ? { allowedRoleCount } : {}),
        lockedChapterCount: chapterCountMap.get(id) ?? 0,
      };
    }
  } else if (restrictedBookIds.size > 0) {
    const guestRoles = auth.discordRoles ?? [];
    const roleQuery =
      guestRoles.length > 0
        ? db
            .prepare(
              `SELECT DISTINCT book_id FROM book_role_grants WHERE role_id IN (${guestRoles.map(() => '?').join(', ')})`,
            )
            .bind(...guestRoles)
            .all<{ book_id: string }>()
        : Promise.resolve({ results: [] as Array<{ book_id: string }> });

    const [grantsRes, roleGrantsRes] = await Promise.all([
      db
        .prepare('SELECT book_id FROM book_guest_grants WHERE discord_user_id = ?')
        .bind(auth.userId)
        .all<{ book_id: string }>(),
      roleQuery,
    ]);
    for (const row of [...(grantsRes.results || []), ...(roleGrantsRes.results || [])]) {
      if (restrictedBookIds.has(row.book_id)) {
        allowedRestrictedBookIds.add(row.book_id);
      }
    }
  }

  return {
    publicOverrideBookIds,
    restrictedBookIds,
    allowedRestrictedBookIds,
    ownerBookAccess,
  };
}

export function computeGuestLockedShelfKeys(
  rawBooks: readonly { id: string; shelf: string }[],
  shelfAccess: {
    restrictedKeys: ReadonlySet<string>;
    allowedRestrictedKeys: ReadonlySet<string>;
  },
  bookAccess: {
    publicOverrideBookIds: ReadonlySet<string>;
    restrictedBookIds: ReadonlySet<string>;
    allowedRestrictedBookIds: ReadonlySet<string>;
  },
): Set<string> {
  const stats = new Map<string, { total: number; locked: number }>();
  for (const book of rawBooks) {
    const sk = toShelfAccessKey(book.shelf);
    const locked = resolveGuestBookLocked(book.id, sk, shelfAccess, bookAccess);
    const cur = stats.get(sk) ?? { total: 0, locked: 0 };
    cur.total += 1;
    if (locked) cur.locked += 1;
    stats.set(sk, cur);
  }

  const lockedShelves = new Set<string>();
  for (const [sk, entry] of stats.entries()) {
    if (entry.total > 0 && entry.locked === entry.total) {
      lockedShelves.add(sk);
    }
  }
  for (const sk of shelfAccess.restrictedKeys) {
    if (!stats.has(sk) && !shelfAccess.allowedRestrictedKeys.has(sk)) {
      lockedShelves.add(sk);
    }
  }
  return lockedShelves;
}

export async function assertGuestBookEffectiveAccess(
  db: D1Database,
  auth: AuthContext,
  bookId: string,
): Promise<void> {
  if (auth.role === 'owner') return;
  await ensureShelfAccessTables(db);
  await ensureBookChapterAccessTables(db);

  const bookRow = await db
    .prepare('SELECT shelf FROM books WHERE id = ?')
    .bind(bookId)
    .first<{ shelf: string }>();
  if (!bookRow) {
    throw new HttpError('Không tìm thấy sách.', 404);
  }

  const bookRule = await db
    .prepare('SELECT access_mode FROM book_access_rules WHERE book_id = ?')
    .bind(bookId)
    .first<{ access_mode: 'public' | 'restricted' }>();

  if (bookRule?.access_mode === 'public') return;

  if (bookRule?.access_mode === 'restricted') {
    const guestRoles = auth.discordRoles ?? [];
    const [userGranted, roleGranted] = await Promise.all([
      db
        .prepare('SELECT 1 AS ok FROM book_guest_grants WHERE book_id = ? AND discord_user_id = ?')
        .bind(bookId, auth.userId)
        .first<{ ok: number }>(),
      guestRoles.length > 0
        ? db
            .prepare(
              `SELECT 1 AS ok FROM book_role_grants WHERE book_id = ? AND role_id IN (${guestRoles.map(() => '?').join(', ')}) LIMIT 1`,
            )
            .bind(bookId, ...guestRoles)
            .first<{ ok: number }>()
        : Promise.resolve(null),
    ]);
    if (!userGranted && !roleGranted) {
      throw new HttpError(
        '🔒 Tập sách này chỉ mở quyền đọc cho thành viên hoặc role Discord được chỉ định.',
        403,
      );
    }
    return;
  }

  const shelfKey = toShelfAccessKey(bookRow.shelf);
  const shelfAccess = await loadShelfAccessSnapshot(db, auth);
  if (
    shelfAccess.restrictedKeys.has(shelfKey) &&
    !shelfAccess.allowedRestrictedKeys.has(shelfKey)
  ) {
    throw new HttpError(
      '🔒 Bộ truyện này chỉ mở quyền đọc cho thành viên Discord được chỉ định.',
      403,
    );
  }
}

export async function assertGuestShelfEffectiveAccess(
  db: D1Database,
  auth: AuthContext,
  rawShelfName: string,
): Promise<void> {
  if (auth.role === 'owner') return;
  const shelfKey = toShelfAccessKey(rawShelfName);
  const [booksRes, shelfAccess, bookAccess] = await Promise.all([
    db.prepare('SELECT id, shelf FROM books').all<{ id: string; shelf: string }>(),
    loadShelfAccessSnapshot(db, auth),
    loadBookAccessSnapshot(db, auth),
  ]);
  const shelfBooks = (booksRes.results || []).filter(
    (b) => typeof b.shelf === 'string' && toShelfAccessKey(b.shelf) === shelfKey,
  );
  if (shelfBooks.length > 0) {
    const anyOpen = shelfBooks.some(
      (b) => !resolveGuestBookLocked(b.id, shelfKey, shelfAccess, bookAccess),
    );
    if (!anyOpen) {
      throw new HttpError(
        '🔒 Bộ truyện này chỉ mở quyền đọc cho thành viên Discord được chỉ định.',
        403,
      );
    }
    return;
  }
  if (
    shelfAccess.restrictedKeys.has(shelfKey) &&
    !shelfAccess.allowedRestrictedKeys.has(shelfKey)
  ) {
    throw new HttpError(
      '🔒 Bộ truyện này chỉ mở quyền đọc cho thành viên Discord được chỉ định.',
      403,
    );
  }
}

export async function loadGuestLockedChapterKeysForBook(
  db: D1Database,
  auth: AuthContext,
  bookId: string,
): Promise<Set<string>> {
  if (auth.role === 'owner') return new Set<string>();
  await Promise.all([ensureShelfAccessTables(db), ensureBookChapterAccessTables(db)]);

  const rulesRes = await db
    .prepare(
      "SELECT chapter_key, COALESCE(inherit_parent, 1) AS inherit_parent FROM chapter_access_rules WHERE book_id = ? AND access_mode = 'restricted'",
    )
    .bind(bookId)
    .all<{ chapter_key: string; inherit_parent: number }>();

  const chapterRules = (rulesRes.results || [])
    .map((row) => ({
      chapterKey: toCanonicalChapterKey(row.chapter_key),
      inheritParent: row.inherit_parent !== 0,
    }))
    .filter((r) => Boolean(r.chapterKey));

  if (chapterRules.length === 0) return new Set<string>();

  const guestRoles = auth.discordRoles ?? [];
  const needParentCheck = chapterRules.some((r) => r.inheritParent);

  const [grantsRes, chRolesRes, bookRow, bookRuleRow, bookGrantRow, bookRoleRow, shelfAccess] =
    await Promise.all([
      db
        .prepare(
          'SELECT chapter_key FROM chapter_guest_grants WHERE book_id = ? AND discord_user_id = ?',
        )
        .bind(bookId, auth.userId)
        .all<{ chapter_key: string }>(),
      guestRoles.length > 0
        ? db
            .prepare(
              `SELECT DISTINCT chapter_key FROM chapter_role_grants WHERE book_id = ? AND role_id IN (${guestRoles.map(() => '?').join(', ')})`,
            )
            .bind(bookId, ...guestRoles)
            .all<{ chapter_key: string }>()
        : Promise.resolve({ results: [] as Array<{ chapter_key: string }> }),
      needParentCheck
        ? db.prepare('SELECT shelf FROM books WHERE id = ?').bind(bookId).first<{ shelf: string }>()
        : Promise.resolve(null),
      needParentCheck
        ? db
            .prepare('SELECT access_mode FROM book_access_rules WHERE book_id = ?')
            .bind(bookId)
            .first<{ access_mode: 'public' | 'restricted' }>()
        : Promise.resolve(null),
      needParentCheck
        ? db
            .prepare('SELECT 1 AS ok FROM book_guest_grants WHERE book_id = ? AND discord_user_id = ?')
            .bind(bookId, auth.userId)
            .first<{ ok: number }>()
        : Promise.resolve(null),
      needParentCheck && guestRoles.length > 0
        ? db
            .prepare(
              `SELECT 1 AS ok FROM book_role_grants WHERE book_id = ? AND role_id IN (${guestRoles.map(() => '?').join(', ')}) LIMIT 1`,
            )
            .bind(bookId, ...guestRoles)
            .first<{ ok: number }>()
        : Promise.resolve(null),
      needParentCheck ? loadShelfAccessSnapshot(db, auth) : Promise.resolve(null),
    ]);

  const chapterUserGrantedKeys = new Set<string>();
  for (const row of grantsRes.results || []) {
    const key = toCanonicalChapterKey(row.chapter_key);
    if (key) chapterUserGrantedKeys.add(key);
  }
  const chapterRoleGrantedKeys = new Set<string>();
  for (const row of chRolesRes.results || []) {
    const key = toCanonicalChapterKey(row.chapter_key);
    if (key) chapterRoleGrantedKeys.add(key);
  }

  let hasParentExplicitGrant = false;
  if (needParentCheck && bookRow) {
    const shelfKey = toShelfAccessKey(bookRow.shelf);
    const bookAccessMode: BookAccessMode = bookRuleRow?.access_mode ?? 'inherit';
    hasParentExplicitGrant = resolveParentExplicitGrant({
      bookAccessMode,
      hasBookDirectGrant: Boolean(bookGrantRow || bookRoleRow),
      isShelfRestricted: Boolean(shelfAccess?.restrictedKeys.has(shelfKey)),
      hasShelfDirectGrant: Boolean(shelfAccess?.allowedRestrictedKeys.has(shelfKey)),
    });
  }

  return computeGuestLockedChapterKeys({
    chapterRules,
    chapterUserGrantedKeys,
    chapterRoleGrantedKeys,
    hasParentExplicitGrant,
  });
}

export async function assertGuestChapterAccess(
  db: D1Database,
  auth: AuthContext,
  bookId: string,
  chapterId: string,
): Promise<void> {
  if (auth.role === 'owner') return;
  const canonicalKey = toCanonicalChapterKey(chapterId);
  if (!canonicalKey) return;
  const lockedKeys = await loadGuestLockedChapterKeysForBook(db, auth, bookId);
  if (lockedKeys.has(canonicalKey)) {
    throw new HttpError(
      '🔒 Chương này chỉ mở cho thành viên Discord được chỉ định.',
      403,
    );
  }
}
