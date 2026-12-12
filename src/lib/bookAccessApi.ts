import type {
  AccessGrantRole,
  BookAccessMode,
  BookAccessSummary,
  ShelfAccessGrantUser,
} from '@/types';
import { apiFetch, assertApiConfigured, isCloudMode } from '@/lib/api';

export interface AdminBookChapterAccessItem {
  chapterKey: string;
  title: string;
  chapterNumber: number | null;
  partCount: number;
  locked: boolean;
  inheritParent: boolean;
  allowedUsers: ShelfAccessGrantUser[];
  allowedRoles: AccessGrantRole[];
}

export interface AdminBookAccessDetail {
  bookId: string;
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

export interface SaveAdminBookAccessInput {
  bookId: string;
  mode: BookAccessMode;
  allowedUsers: Array<{ discordUserId: string; label?: string | null }>;
  allowedRoles?: Array<{ roleId: string; roleName?: string | null }>;
  chapters: Array<{
    chapterKey: string;
    inheritParent?: boolean;
    allowedUsers: Array<{ discordUserId: string; label?: string | null }>;
    allowedRoles?: Array<{ roleId: string; roleName?: string | null }>;
  }>;
}

export async function fetchAdminBookAccessDetail(
  bookId: string,
  signal?: AbortSignal,
): Promise<AdminBookAccessDetail> {
  assertApiConfigured();
  if (!isCloudMode) {
    return {
      bookId,
      shelfKey: '',
      shelfRestricted: false,
      shelfAllowedCount: 0,
      shelfAllowedRoleCount: 0,
      hasGuestPack: false,
      bookRule: { mode: 'inherit', allowedUsers: [], allowedRoles: [] },
      chapters: [],
    };
  }

  const res = await apiFetch(`/api/admin/books/${encodeURIComponent(bookId)}/access`, {
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AdminBookAccessDetail> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể tải cấu hình phân quyền cho tập sách.');
  }
  return {
    bookId: data.bookId || bookId,
    shelfKey: data.shelfKey || '',
    shelfRestricted: Boolean(data.shelfRestricted),
    shelfAllowedCount: Number(data.shelfAllowedCount ?? 0),
    shelfAllowedRoleCount: Number(data.shelfAllowedRoleCount ?? 0),
    hasGuestPack: Boolean(data.hasGuestPack),
    bookRule: {
      mode:
        data.bookRule?.mode === 'public' || data.bookRule?.mode === 'restricted'
          ? data.bookRule.mode
          : 'inherit',
      allowedUsers: Array.isArray(data.bookRule?.allowedUsers) ? data.bookRule.allowedUsers : [],
      allowedRoles: Array.isArray(data.bookRule?.allowedRoles) ? data.bookRule.allowedRoles : [],
    },
    chapters: Array.isArray(data.chapters)
      ? data.chapters.map((ch) => ({
          ...ch,
          inheritParent: ch.inheritParent !== false,
          allowedUsers: Array.isArray(ch.allowedUsers) ? ch.allowedUsers : [],
          allowedRoles: Array.isArray(ch.allowedRoles) ? ch.allowedRoles : [],
        }))
      : [],
  };
}

export async function saveAdminBookAccessConfig(
  input: SaveAdminBookAccessInput,
): Promise<{ summary: BookAccessSummary | null }> {
  assertApiConfigured();
  if (!isCloudMode) {
    if (input.mode === 'inherit' && input.chapters.length === 0) {
      return { summary: null };
    }
    const roleCount = input.mode === 'restricted' ? (input.allowedRoles?.length ?? 0) : 0;
    return {
      summary: {
        mode: input.mode,
        allowedCount: input.mode === 'restricted' ? input.allowedUsers.length : 0,
        ...(roleCount > 0 ? { allowedRoleCount: roleCount } : {}),
        lockedChapterCount: input.chapters.length,
      },
    };
  }

  const res = await apiFetch(`/api/admin/books/${encodeURIComponent(input.bookId)}/access`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: input.mode,
      allowedUsers: input.allowedUsers,
      allowedRoles: input.allowedRoles ?? [],
      chapters: input.chapters,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    summary?: BookAccessSummary | null;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể lưu phân quyền tập sách và chương.');
  }
  return { summary: data.summary ?? null };
}

export interface AccessMemberMeta {
  discordUserId: string;
  label: string | null;
}

export interface AccessRoleMeta {
  roleId: string;
  roleName: string | null;
}

export interface ChapterDraftMapEntry {
  locked: boolean;
  inheritParent: boolean;
  allowedMap: Map<string, AccessMemberMeta>;
  allowedRoleMap: Map<string, AccessRoleMeta>;
}

export function buildMemberMetaMap(
  users: readonly { discordUserId: string; discordUsername?: string | null; label?: string | null }[],
): Map<string, AccessMemberMeta> {
  const map = new Map<string, AccessMemberMeta>();
  for (const u of users) {
    map.set(u.discordUserId, {
      discordUserId: u.discordUserId,
      label: u.discordUsername || u.label || null,
    });
  }
  return map;
}

export function buildRoleMetaMap(
  roles: readonly { roleId: string; roleName?: string | null }[] | undefined,
): Map<string, AccessRoleMeta> {
  const map = new Map<string, AccessRoleMeta>();
  for (const r of roles ?? []) {
    map.set(r.roleId, { roleId: r.roleId, roleName: r.roleName || null });
  }
  return map;
}

function defaultChapterDraft(): ChapterDraftMapEntry {
  return {
    locked: false,
    inheritParent: true,
    allowedMap: new Map(),
    allowedRoleMap: new Map(),
  };
}

export function toggleChapterDraftLock(
  prev: Map<string, ChapterDraftMapEntry>,
  chapterKey: string,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  const cur = next.get(chapterKey) ?? defaultChapterDraft();
  next.set(chapterKey, { ...cur, locked: !cur.locked });
  return next;
}

export function toggleChapterDraftInheritParent(
  prev: Map<string, ChapterDraftMapEntry>,
  chapterKey: string,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  const cur = next.get(chapterKey) ?? { ...defaultChapterDraft(), locked: true };
  next.set(chapterKey, { ...cur, locked: true, inheritParent: !cur.inheritParent });
  return next;
}

export function setAllLockedChaptersInheritParent(
  prev: Map<string, ChapterDraftMapEntry>,
  inheritParent: boolean,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  for (const [k, cur] of next.entries()) {
    if (cur.locked) next.set(k, { ...cur, inheritParent });
  }
  return next;
}

export function lockChapterDraftsFromIndex(
  prev: Map<string, ChapterDraftMapEntry>,
  chapters: readonly Pick<AdminBookChapterAccessItem, 'chapterKey'>[],
  startIdx: number,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  for (let i = startIdx; i < chapters.length; i += 1) {
    const k = chapters[i].chapterKey;
    const cur = next.get(k) ?? defaultChapterDraft();
    next.set(k, { ...cur, locked: true });
  }
  return next;
}

export function unlockAllChapterDrafts(
  prev: Map<string, ChapterDraftMapEntry>,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  for (const [k, cur] of next.entries()) next.set(k, { ...cur, locked: false });
  return next;
}

export function toggleChapterDraftMember(
  prev: Map<string, ChapterDraftMapEntry>,
  chapterKey: string,
  discordUserId: string,
  label: string | null,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  const cur = next.get(chapterKey) ?? { ...defaultChapterDraft(), locked: true };
  const allowedMap = new Map(cur.allowedMap);
  if (allowedMap.has(discordUserId)) allowedMap.delete(discordUserId);
  else allowedMap.set(discordUserId, { discordUserId, label });
  next.set(chapterKey, { ...cur, locked: true, allowedMap });
  return next;
}

export function toggleChapterDraftRole(
  prev: Map<string, ChapterDraftMapEntry>,
  chapterKey: string,
  roleId: string,
  roleName: string | null,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  const cur = next.get(chapterKey) ?? { ...defaultChapterDraft(), locked: true };
  const allowedRoleMap = new Map(cur.allowedRoleMap);
  if (allowedRoleMap.has(roleId)) allowedRoleMap.delete(roleId);
  else allowedRoleMap.set(roleId, { roleId, roleName });
  next.set(chapterKey, { ...cur, locked: true, allowedRoleMap });
  return next;
}

export function applyMembersToLockedChapterDrafts(
  prev: Map<string, ChapterDraftMapEntry>,
  sourceMap: ReadonlyMap<string, AccessMemberMeta>,
  sourceRoleMap?: ReadonlyMap<string, AccessRoleMeta>,
  inheritParent?: boolean,
): Map<string, ChapterDraftMapEntry> {
  const next = new Map(prev);
  for (const [k, cur] of next.entries()) {
    if (cur.locked) {
      next.set(k, {
        locked: true,
        inheritParent: inheritParent ?? cur.inheritParent,
        allowedMap: new Map(sourceMap),
        allowedRoleMap: sourceRoleMap ? new Map(sourceRoleMap) : new Map(cur.allowedRoleMap),
      });
    }
  }
  return next;
}
