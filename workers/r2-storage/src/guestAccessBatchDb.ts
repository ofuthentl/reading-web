import { type AuthContext, HttpError, ensureDiscordAccessTable } from './auth';
import {
  type BookAccessMode,
  computeGuestLockedChapterKeys,
  ensureBookChapterAccessTables,
  resolveParentExplicitGrant,
  toCanonicalChapterKey,
} from './bookChapterAccessDb';
import { ensureShelfAccessTables, toShelfAccessKey } from './shelfAccessDb';

const MAX_LEGACY_PACK_MEDIA_CACHE = 32;
export const MAX_LEGACY_SCAN_CHAPTERS = 2000;

interface LegacyPackScanState {
  unlockedMedia: Set<number>;
  nextChapterIndex: number;
  scannedOpenChapters: number;
  fullyScanned: boolean;
}

// Bộ nhớ đệm LRU tăng dần theo isolate cho gói guest-pack cũ chưa có trường `media.ch` (Lỗi #50)
// Hỗ trợ sách dài tới 2.000 chương và dừng sớm ngay khi gặp chương mở đầu tiên chứa `mediaIndex`.
const legacyPackScanCache = new Map<string, LegacyPackScanState>();
const inFlightLegacyPackMap = new Map<string, Promise<boolean>>();

export interface GuestBookBatchResult {
  fileKey: string | null;
  packKey: string;
  manifestJson: string;
  lockedChapterKeys: Set<string>;
}

/**
 * Gom toàn bộ kiểm tra phân quyền 3 tầng (sách → kệ → chương) + đọc `file_key` + `book_guest_packs`
 * vào ĐÚNG 1 lượt `db.batch(...)` duy nhất thay vì 5–6 truy vấn D1 tuần tự (QĐ-3A).
 */
export async function loadGuestBookAccessAndPackBatch(
  db: D1Database,
  auth: AuthContext,
  bookId: string,
): Promise<GuestBookBatchResult> {
  if (auth.role === 'owner') {
    await ensureDiscordAccessTable(db);
    const [bookRes, packRes] = await db.batch([
      db.prepare('SELECT shelf, file_key FROM books WHERE id = ?').bind(bookId),
      db
        .prepare('SELECT pack_key, manifest_json FROM book_guest_packs WHERE book_id = ?')
        .bind(bookId),
    ]);
    const bookRow = (bookRes.results?.[0] as { shelf: string; file_key: string } | undefined) ?? null;
    if (!bookRow) {
      throw new HttpError('Không tìm thấy sách.', 404);
    }
    const packRow =
      (packRes.results?.[0] as { pack_key: string; manifest_json: string } | undefined) ?? null;
    if (!packRow) {
      throw new HttpError(
        'Sách này chưa bật gói đọc chế độ khách. Hãy nhờ chủ thư viện bấm đồng bộ bảo mật cho sách này.',
        404,
      );
    }
    return {
      fileKey: bookRow.file_key ?? null,
      packKey: packRow.pack_key,
      manifestJson: packRow.manifest_json,
      lockedChapterKeys: new Set<string>(),
    };
  }

  await Promise.all([
    ensureDiscordAccessTable(db),
    ensureShelfAccessTables(db),
    ensureBookChapterAccessTables(db),
  ]);

  const guestRoles = auth.discordRoles ?? [];
  const rolePlaceholders = guestRoles.map(() => '?').join(', ');
  const batchStmts: D1PreparedStatement[] = [
    db.prepare('SELECT shelf, file_key FROM books WHERE id = ?').bind(bookId),
    db.prepare('SELECT access_mode FROM book_access_rules WHERE book_id = ?').bind(bookId),
    db
      .prepare('SELECT 1 AS ok FROM book_guest_grants WHERE book_id = ? AND discord_user_id = ?')
      .bind(bookId, auth.userId),
    db.prepare("SELECT shelf_key FROM shelf_access_rules WHERE access_mode = 'restricted'"),
    db
      .prepare('SELECT shelf_key FROM shelf_guest_grants WHERE discord_user_id = ?')
      .bind(auth.userId),
    db
      .prepare(
        "SELECT chapter_key, COALESCE(inherit_parent, 1) AS inherit_parent FROM chapter_access_rules WHERE book_id = ? AND access_mode = 'restricted'",
      )
      .bind(bookId),
    db
      .prepare(
        'SELECT chapter_key FROM chapter_guest_grants WHERE book_id = ? AND discord_user_id = ?',
      )
      .bind(bookId, auth.userId),
    db
      .prepare('SELECT pack_key, manifest_json FROM book_guest_packs WHERE book_id = ?')
      .bind(bookId),
  ];

  if (guestRoles.length > 0) {
    batchStmts.push(
      db
        .prepare(
          `SELECT 1 AS ok FROM book_role_grants WHERE book_id = ? AND role_id IN (${rolePlaceholders}) LIMIT 1`,
        )
        .bind(bookId, ...guestRoles),
      db
        .prepare(`SELECT DISTINCT shelf_key FROM shelf_role_grants WHERE role_id IN (${rolePlaceholders})`)
        .bind(...guestRoles),
      db
        .prepare(
          `SELECT DISTINCT chapter_key FROM chapter_role_grants WHERE book_id = ? AND role_id IN (${rolePlaceholders})`,
        )
        .bind(bookId, ...guestRoles),
    );
  }

  const batchResults = await db.batch(batchStmts);
  const [
    bookRes,
    bookRuleRes,
    bookGrantRes,
    shelfRulesRes,
    shelfGrantsRes,
    chapterRulesRes,
    chapterGrantsRes,
    packRes,
    bookRoleRes,
    shelfRolesRes,
    chapterRolesRes,
  ] = batchResults;

  const bookRow = (bookRes.results?.[0] as { shelf: string; file_key: string } | undefined) ?? null;
  if (!bookRow) {
    throw new HttpError('Không tìm thấy sách.', 404);
  }
  const bookRule =
    (bookRuleRes.results?.[0] as { access_mode: 'public' | 'restricted' } | undefined) ?? null;
  const bookGrant = (bookGrantRes.results?.[0] as { ok: number } | undefined) ?? null;
  const bookRoleGrant = (bookRoleRes?.results?.[0] as { ok: number } | undefined) ?? null;
  const hasBookDirectGrant = Boolean(bookGrant || bookRoleGrant);

  const shelfKey = toShelfAccessKey(bookRow.shelf);
  const restrictedShelves = new Set<string>();
  for (const row of (shelfRulesRes.results || []) as Array<{ shelf_key: string }>) {
    if (row.shelf_key) restrictedShelves.add(toShelfAccessKey(row.shelf_key));
  }
  const isShelfRestricted = restrictedShelves.has(shelfKey);

  const allowedShelves = new Set<string>();
  for (const row of [
    ...((shelfGrantsRes.results || []) as Array<{ shelf_key: string }>),
    ...((shelfRolesRes?.results || []) as Array<{ shelf_key: string }>),
  ]) {
    if (row.shelf_key) allowedShelves.add(toShelfAccessKey(row.shelf_key));
  }
  const hasShelfDirectGrant = isShelfRestricted && allowedShelves.has(shelfKey);

  if (bookRule?.access_mode === 'restricted') {
    if (!hasBookDirectGrant) {
      throw new HttpError(
        '🔒 Tập sách này chỉ mở quyền đọc cho thành viên hoặc role Discord được chỉ định.',
        403,
      );
    }
  } else if (bookRule?.access_mode !== 'public') {
    if (isShelfRestricted && !hasShelfDirectGrant) {
      throw new HttpError(
        '🔒 Bộ truyện này chỉ mở quyền đọc cho thành viên hoặc role Discord được chỉ định.',
        403,
      );
    }
  }

  const packRow =
    (packRes.results?.[0] as { pack_key: string; manifest_json: string } | undefined) ?? null;
  if (!packRow) {
    throw new HttpError(
      'Sách này chưa bật gói đọc chế độ khách. Hãy nhờ chủ thư viện bấm đồng bộ bảo mật cho sách này.',
      404,
    );
  }

  const chapterRules = (
    (chapterRulesRes.results || []) as Array<{ chapter_key: string; inherit_parent?: number }>
  ).map((row) => ({
    chapterKey: toCanonicalChapterKey(row.chapter_key),
    inheritParent: row.inherit_parent !== 0,
  }));

  const chapterUserGrantedKeys = new Set<string>();
  for (const row of (chapterGrantsRes.results || []) as Array<{ chapter_key: string }>) {
    const key = toCanonicalChapterKey(row.chapter_key);
    if (key) chapterUserGrantedKeys.add(key);
  }
  const chapterRoleGrantedKeys = new Set<string>();
  for (const row of (chapterRolesRes?.results || []) as Array<{ chapter_key: string }>) {
    const key = toCanonicalChapterKey(row.chapter_key);
    if (key) chapterRoleGrantedKeys.add(key);
  }

  const bookAccessMode: BookAccessMode = bookRule?.access_mode ?? 'inherit';
  const hasParentExplicitGrant = resolveParentExplicitGrant({
    bookAccessMode,
    hasBookDirectGrant,
    isShelfRestricted,
    hasShelfDirectGrant,
  });

  const lockedChapterKeys = computeGuestLockedChapterKeys({
    chapterRules,
    chapterUserGrantedKeys,
    chapterRoleGrantedKeys,
    hasParentExplicitGrant,
  });

  return {
    fileKey: bookRow.file_key ?? null,
    packKey: packRow.pack_key,
    manifestJson: packRow.manifest_json,
    lockedChapterKeys,
  };
}

function getOrInitLegacyScanState(cacheKey: string): LegacyPackScanState {
  const existing = legacyPackScanCache.get(cacheKey);
  if (existing) {
    legacyPackScanCache.delete(cacheKey);
    legacyPackScanCache.set(cacheKey, existing);
    return existing;
  }
  if (legacyPackScanCache.size >= MAX_LEGACY_PACK_MEDIA_CACHE) {
    const oldestKey = legacyPackScanCache.keys().next().value;
    if (oldestKey !== undefined) legacyPackScanCache.delete(oldestKey);
  }
  const fresh: LegacyPackScanState = {
    unlockedMedia: new Set<number>(),
    nextChapterIndex: 0,
    scannedOpenChapters: 0,
    fullyScanned: false,
  };
  legacyPackScanCache.set(cacheKey, fresh);
  return fresh;
}

export async function scanMediaUnlockedLegacy(
  bucket: R2Bucket,
  packKey: string,
  cacheKey: string,
  chapters: readonly { id: string; offset: number; length: number }[],
  targetMediaIndex: number,
  lockedChapterKeys: ReadonlySet<string>,
): Promise<boolean> {
  const state = getOrInitLegacyScanState(cacheKey);
  if (state.unlockedMedia.has(targetMediaIndex)) return true;
  if (state.fullyScanned) return false;

  const prevInFlight = inFlightLegacyPackMap.get(cacheKey);
  if (prevInFlight) {
    await prevInFlight.catch(() => false);
    if (state.unlockedMedia.has(targetMediaIndex)) return true;
    if (state.fullyScanned) return false;
  }

  const runScan = async (): Promise<boolean> => {
    const packObj = await bucket.get(packKey);
    if (!packObj) throw new HttpError('Không tìm thấy gói chương trên kho lưu trữ.', 404);
    const packBytes = new Uint8Array(await packObj.arrayBuffer());

    while (state.nextChapterIndex < chapters.length) {
      const chMeta = chapters[state.nextChapterIndex];
      state.nextChapterIndex += 1;

      const canonicalKey = toCanonicalChapterKey(chMeta.id);
      if (canonicalKey && lockedChapterKeys.has(canonicalKey)) continue;
      if (state.scannedOpenChapters >= MAX_LEGACY_SCAN_CHAPTERS) {
        state.fullyScanned = true;
        break;
      }
      if (
        chMeta.offset < 0 ||
        chMeta.length <= 0 ||
        chMeta.offset + chMeta.length > packBytes.byteLength
      ) {
        continue;
      }

      const slice = packBytes.subarray(chMeta.offset, chMeta.offset + chMeta.length);
      const stream = new Blob([slice]).stream().pipeThrough(new DecompressionStream('gzip'));
      const jsonStr = await new Response(stream).text();
      state.scannedOpenChapters += 1;

      if (jsonStr.includes('"mediaIndex"')) {
        const parsed = JSON.parse(jsonStr) as {
          blocks?: Array<{ kind?: string; mediaIndex?: number }>;
        };
        for (const block of parsed.blocks || []) {
          if (block.kind === 'img' && typeof block.mediaIndex === 'number') {
            state.unlockedMedia.add(block.mediaIndex);
          }
        }
        // Dừng sớm ngay khi tìm thấy chương mở đầu tiên chứa mediaIndex mục tiêu (Lỗi #50)
        if (state.unlockedMedia.has(targetMediaIndex)) {
          if (state.nextChapterIndex >= chapters.length) {
            state.fullyScanned = true;
          }
          return true;
        }
      }
    }

    if (state.nextChapterIndex >= chapters.length) {
      state.fullyScanned = true;
    }
    return state.unlockedMedia.has(targetMediaIndex);
  };

  const task = runScan().finally(() => {
    if (inFlightLegacyPackMap.get(cacheKey) === task) {
      inFlightLegacyPackMap.delete(cacheKey);
    }
  });
  inFlightLegacyPackMap.set(cacheKey, task);
  return task;
}

/**
 * Kiểm tra quyền truy cập ảnh minh hoạ trong sách có chương bị khoá (QĐ-3A):
 * - Gói mới có `media.ch`: kiểm tra tức thì O(1), 0 lượt đọc R2.
 * - Gói cũ chưa có `media.ch`: quét tăng dần + dừng sớm (hỗ trợ sách dài tới 2.000 chương) + LRU theo `(packKey, lockedKeys)`.
 */
export async function assertGuestMediaInUnlockedChaptersFast(
  bucket: R2Bucket,
  packKey: string,
  chapters: readonly { id: string; offset: number; length: number }[],
  mediaIndex: number,
  mediaChapterKeys: readonly string[] | undefined,
  lockedChapterKeys: ReadonlySet<string>,
): Promise<void> {
  if (lockedChapterKeys.size === 0) return;
  const effectiveLockedSet = new Set<string>();
  let hasAnyUnlockedChapter = false;
  for (const ch of chapters) {
    const canonical = toCanonicalChapterKey(ch.id);
    if (canonical && lockedChapterKeys.has(canonical)) {
      effectiveLockedSet.add(canonical);
    } else {
      hasAnyUnlockedChapter = true;
    }
  }
  if (effectiveLockedSet.size === 0) return;

  if (Array.isArray(mediaChapterKeys) && mediaChapterKeys.length > 0) {
    const isUnlocked = mediaChapterKeys.some(
      (k) => !lockedChapterKeys.has(toCanonicalChapterKey(k)),
    );
    if (isUnlocked) return;
    throw new HttpError('🔒 Ảnh minh hoạ này thuộc chương bị khoá.', 403);
  }

  if (!hasAnyUnlockedChapter) {
    throw new HttpError('🔒 Ảnh minh hoạ này thuộc chương bị khoá.', 403);
  }

  const effectiveLockedKeys = Array.from(effectiveLockedSet).sort();
  const cacheKey = `${packKey}\0${effectiveLockedKeys.join('\0')}`;
  const isUnlocked = await scanMediaUnlockedLegacy(
    bucket,
    packKey,
    cacheKey,
    chapters,
    mediaIndex,
    lockedChapterKeys,
  );
  if (isUnlocked) {
    return;
  }

  throw new HttpError('🔒 Ảnh minh hoạ này thuộc chương bị khoá.', 403);
}
