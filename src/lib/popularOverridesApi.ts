import type { PopularOverrideInfo } from '@/types';
import { apiFetch, assertApiConfigured, isCloudMode } from '@/lib/authSession';
import { clearLibraryStateCache } from '@/lib/libraryStateCache';

export type PopularPinDurationDays = 7 | 14 | 30 | null;

export const LOCAL_POPULAR_OVERRIDES_STORAGE_KEY = 'ofu-library-local-popular-overrides-v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_PINS = 10;

export interface PopularOverrideMutationResult {
  ok: boolean;
  bookId: string;
  override?: PopularOverrideInfo;
  popularOverrides: Record<string, PopularOverrideInfo>;
  weeklyPopular: string[];
}

export function readLocalPopularOverrides(now = Date.now()): Record<string, PopularOverrideInfo> {
  try {
    const raw = localStorage.getItem(LOCAL_POPULAR_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PopularOverrideInfo>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, PopularOverrideInfo> = {};
    for (const [bookId, item] of Object.entries(parsed)) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.expiresAt === 'number' && item.expiresAt <= now) continue;
      out[bookId] = {
        sortOrder: Number.isInteger(item.sortOrder) ? Math.min(10, Math.max(1, item.sortOrder)) : 1,
        expiresAt: typeof item.expiresAt === 'number' ? item.expiresAt : null,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : now,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeLocalPopularOverrides(map: Record<string, PopularOverrideInfo>): void {
  try {
    localStorage.setItem(LOCAL_POPULAR_OVERRIDES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors in local dev
  }
}

function computeLocalWeeklyOrder(
  overrides: Record<string, PopularOverrideInfo>,
  fallbackBookIds: readonly string[],
): string[] {
  const validIds = new Set(fallbackBookIds);
  const pinned = Object.entries(overrides)
    .filter(([id]) => validIds.size === 0 || validIds.has(id))
    .sort(([, a], [, b]) => a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt)
    .map(([id]) => id);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of [...pinned, ...fallbackBookIds]) {
    if (out.length >= MAX_ACTIVE_PINS) break;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function formatPopularPinRemaining(
  expiresAt: number | null,
  now = Date.now(),
): string {
  if (expiresAt === null) {
    return 'Không hết hạn (bỏ ghim tay bất kỳ lúc nào)';
  }
  const remainMs = Math.max(0, expiresAt - now);
  const days = Math.max(1, Math.ceil(remainMs / DAY_MS));
  const dateStr = new Date(expiresAt).toLocaleDateString('vi-VN');
  return `Còn ~${days} ngày · hết hạn ${dateStr}`;
}

export async function pinBookToPopularApi(
  bookId: string,
  options: { durationDays: PopularPinDurationDays; sortOrder: number },
  localBookIds: readonly string[] = [],
): Promise<PopularOverrideMutationResult> {
  assertApiConfigured();
  if (!isCloudMode) {
    const now = Date.now();
    const current = readLocalPopularOverrides(now);
    const activeCount = Object.keys(current).length;
    if (!current[bookId] && activeCount >= MAX_ACTIVE_PINS) {
      throw new Error(`Đã đạt tối đa ${MAX_ACTIVE_PINS} tập ghim Thịnh hành cùng lúc.`);
    }
    const override: PopularOverrideInfo = {
      sortOrder: Math.min(10, Math.max(1, Math.floor(options.sortOrder || 1))),
      expiresAt: options.durationDays === null ? null : now + options.durationDays * DAY_MS,
      updatedAt: now,
    };
    const next = { ...current, [bookId]: override };
    writeLocalPopularOverrides(next);
    return {
      ok: true,
      bookId,
      override,
      popularOverrides: next,
      weeklyPopular: computeLocalWeeklyOrder(next, localBookIds),
    };
  }

  const res = await apiFetch(`/api/admin/popular-overrides/${encodeURIComponent(bookId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      durationDays: options.durationDays,
      sortOrder: options.sortOrder,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<PopularOverrideMutationResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể ghim tập sách lên mục Thịnh hành.');
  }
  clearLibraryStateCache();
  return {
    ok: Boolean(data.ok ?? true),
    bookId: data.bookId || bookId,
    override: data.override,
    popularOverrides:
      data.popularOverrides && typeof data.popularOverrides === 'object'
        ? data.popularOverrides
        : {},
    weeklyPopular: Array.isArray(data.weeklyPopular) ? data.weeklyPopular : [],
  };
}

export async function unpinBookFromPopularApi(
  bookId: string,
  localBookIds: readonly string[] = [],
): Promise<PopularOverrideMutationResult> {
  assertApiConfigured();
  if (!isCloudMode) {
    const now = Date.now();
    const current = readLocalPopularOverrides(now);
    delete current[bookId];
    writeLocalPopularOverrides(current);
    return {
      ok: true,
      bookId,
      popularOverrides: current,
      weeklyPopular: computeLocalWeeklyOrder(current, localBookIds),
    };
  }

  const res = await apiFetch(`/api/admin/popular-overrides/${encodeURIComponent(bookId)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => ({}))) as Partial<PopularOverrideMutationResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể bỏ ghim tập sách khỏi mục Thịnh hành.');
  }
  clearLibraryStateCache();
  return {
    ok: Boolean(data.ok ?? true),
    bookId: data.bookId || bookId,
    popularOverrides:
      data.popularOverrides && typeof data.popularOverrides === 'object'
        ? data.popularOverrides
        : {},
    weeklyPopular: Array.isArray(data.weeklyPopular) ? data.weeklyPopular : [],
  };
}
