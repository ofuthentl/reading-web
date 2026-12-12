export type BookAccessMode = 'inherit' | 'public' | 'restricted';

export function toCanonicalChapterKey(chapterId: string | null | undefined): string {
  return (chapterId || '').normalize('NFC').trim().replace(/-p\d+$/i, '');
}

export function resolveGuestBookLocked(
  bookId: string,
  shelfKey: string,
  shelfAccess: {
    restrictedKeys: ReadonlySet<string>;
    allowedRestrictedKeys: ReadonlySet<string>;
  },
  bookAccess: {
    publicOverrideBookIds: ReadonlySet<string>;
    restrictedBookIds: ReadonlySet<string>;
    allowedRestrictedBookIds: ReadonlySet<string>;
  },
): boolean {
  if (bookAccess.publicOverrideBookIds.has(bookId)) return false;
  if (bookAccess.restrictedBookIds.has(bookId)) {
    return !bookAccess.allowedRestrictedBookIds.has(bookId);
  }
  return (
    shelfAccess.restrictedKeys.has(shelfKey) &&
    !shelfAccess.allowedRestrictedKeys.has(shelfKey)
  );
}

export function resolveParentExplicitGrant(input: {
  bookAccessMode: BookAccessMode;
  hasBookDirectGrant: boolean;
  isShelfRestricted: boolean;
  hasShelfDirectGrant: boolean;
}): boolean {
  if (input.bookAccessMode === 'restricted') {
    return input.hasBookDirectGrant;
  }
  return input.isShelfRestricted && input.hasShelfDirectGrant;
}

export function computeGuestLockedChapterKeys(input: {
  chapterRules: ReadonlyArray<{ chapterKey: string; inheritParent: boolean }>;
  chapterUserGrantedKeys: ReadonlySet<string>;
  chapterRoleGrantedKeys: ReadonlySet<string>;
  hasParentExplicitGrant: boolean;
}): Set<string> {
  const locked = new Set<string>();
  for (const rule of input.chapterRules) {
    const key = toCanonicalChapterKey(rule.chapterKey);
    if (!key) continue;
    if (input.chapterUserGrantedKeys.has(key)) continue;
    if (input.chapterRoleGrantedKeys.has(key)) continue;
    if (rule.inheritParent && input.hasParentExplicitGrant) continue;
    locked.add(key);
  }
  return locked;
}
