import type { GuestChapterPayload, GuestTocItem, ReadingProgress } from '@/types';

export const MAX_RAM_CHAPTERS = 12;
export const MAX_RAM_BITMAPS = 24;
export const GUEST_MEDIA_FETCH_CONCURRENCY = 3;
export const GUEST_PREFETCH_RATIO_THRESHOLD = 0.78;
export const GUEST_PREFETCH_RATE_LIMIT_COOLDOWN_MS = 60_000;
/** Chỉ kích hoạt tải trước ngầm chương kế khi token bucket còn >= 2.0 để bảo toàn D-028 (vá #7) */
export const GUEST_PREFETCH_MIN_REMAINING_TOKENS = 2.0;

export interface GuestPrefetchGuardInput {
  chapterIndex: number;
  scrollRatio: number;
  tocChapters: readonly GuestTocItem[];
  isCurrentChapterLocked: boolean;
  isLoadingCurrentChapter: boolean;
  hasCurrentChapterError: boolean;
  hasCurrentChapterData: boolean;
  isNextChapterCached: boolean;
  isNextChapterInFlight?: boolean;
  nowMs: number;
  rateLimitCooldownUntilMs: number;
  alreadyAttemptedForTarget: boolean;
  remainingRateLimitTokens?: number | null;
}

/**
 * Xác định chỉ số chương kế tiếp đủ điều kiện tải trước ngầm cho Khách Discord:
 * - Khách đã đọc qua >= 78% chương hiện tại (cả cuộn dọc lẫn lật trang).
 * - Chỉ tải đúng 1 chương kế (`chapterIndex + 1`), bỏ qua chương bị khoá (`D-042`),
 *   bỏ qua nếu đã nằm trong RAM cache / đang tải dở / vừa chạm `429` hoặc
 *   `X-RateLimit-Remaining < 2.0` để tránh phạt oan Token Bucket (`D-028`, `D-047`).
 */
export function shouldPrefetchNextGuestChapter(input: GuestPrefetchGuardInput): number | null {
  if (
    input.isCurrentChapterLocked ||
    input.isLoadingCurrentChapter ||
    input.hasCurrentChapterError ||
    !input.hasCurrentChapterData
  ) {
    return null;
  }
  if (!Number.isFinite(input.scrollRatio) || input.scrollRatio < GUEST_PREFETCH_RATIO_THRESHOLD) {
    return null;
  }
  const nextIndex = input.chapterIndex + 1;
  if (nextIndex <= 0 || nextIndex >= input.tocChapters.length) {
    return null;
  }
  const nextChapter = input.tocChapters[nextIndex];
  if (!nextChapter || nextChapter.locked) {
    return null;
  }
  if (input.isNextChapterCached || input.isNextChapterInFlight || input.alreadyAttemptedForTarget) {
    return null;
  }
  if (input.nowMs < input.rateLimitCooldownUntilMs) {
    return null;
  }
  if (
    typeof input.remainingRateLimitTokens === 'number' &&
    Number.isFinite(input.remainingRateLimitTokens) &&
    input.remainingRateLimitTokens < GUEST_PREFETCH_MIN_REMAINING_TOKENS
  ) {
    return null;
  }
  return nextIndex;
}

export function putChapterInRamCache(
  cache: Map<number, GuestChapterPayload>,
  index: number,
  payload: GuestChapterPayload,
  protectedIndex?: number,
): void {
  if (cache.has(index)) {
    cache.delete(index);
  }
  while (cache.size >= MAX_RAM_CHAPTERS) {
    let evicted = false;
    for (const key of cache.keys()) {
      if (key !== protectedIndex) {
        cache.delete(key);
        evicted = true;
        break;
      }
    }
    if (!evicted) break;
  }
  cache.set(index, payload);
}

export function computeRateLimitCooldownUntil(
  err: unknown,
  nowMs: number,
  fallbackRetryAfterSec = 0,
): number {
  const retryAfterSec =
    (err as { retryAfterSec?: number } | null)?.retryAfterSec ?? fallbackRetryAfterSec;
  const retryMs =
    typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? retryAfterSec * 1000
      : 0;
  return nowMs + Math.max(GUEST_PREFETCH_RATE_LIMIT_COOLDOWN_MS, retryMs);
}

export function resolveGuestUnlockedInitialProgress(
  tocChapters: readonly GuestTocItem[],
  initialProgress?: ReadingProgress,
): ReadingProgress | undefined {
  if (tocChapters.length === 0) return initialProgress;
  let targetIdx = 0;
  if (initialProgress) {
    const byId = tocChapters.findIndex((c) => c.id === initialProgress.chapterId);
    targetIdx =
      byId >= 0
        ? byId
        : Math.max(0, Math.min(initialProgress.chapterIndex || 0, tocChapters.length - 1));
  }
  if (!tocChapters[targetIdx]?.locked) return initialProgress;

  const firstOpenIdx = tocChapters.findIndex((c) => !c.locked);
  if (firstOpenIdx < 0) return initialProgress;
  const openMeta = tocChapters[firstOpenIdx];
  return {
    chapterId: openMeta.id,
    chapterIndex: firstOpenIdx,
    chapterTitle: openMeta.title,
    totalChapters: tocChapters.length,
    scrollRatio: 0,
    scrollTop: 0,
    completed: Boolean(initialProgress?.completed),
    readingSeconds: initialProgress?.readingSeconds,
    rereadCount: initialProgress?.rereadCount,
    updatedAt: initialProgress?.updatedAt ?? Date.now(),
  };
}

export function evictExcessGuestBitmaps(
  bitmapMap: Map<number, ImageBitmap>,
  activeMediaSet: ReadonlySet<number>,
): void {
  while (bitmapMap.size >= MAX_RAM_BITMAPS) {
    let evicted = false;
    for (const [key, bmp] of bitmapMap.entries()) {
      if (!activeMediaSet.has(key)) {
        bmp.close();
        bitmapMap.delete(key);
        evicted = true;
        break;
      }
    }
    if (!evicted) break;
  }
}

export function mergeImageSizeEntries(
  prev: Map<number, { width: number; height: number }>,
  entries: ReadonlyArray<[number, { width: number; height: number }]>,
): Map<number, { width: number; height: number }> {
  let changed = false;
  for (const [idx, dims] of entries) {
    const cur = prev.get(idx);
    if (!cur || cur.width !== dims.width || cur.height !== dims.height) {
      changed = true;
      break;
    }
  }
  if (!changed) return prev;
  const next = new Map(prev);
  for (const [idx, dims] of entries) next.set(idx, dims);
  return next;
}

export interface GuestMediaQueueOutcome {
  failedIndices: number[];
  rateLimitedMessage: string | null;
  authErrorReported: boolean;
}

/**
 * Chạy hàng đợi tải ảnh minh hoạ bảo mật (tối đa 3 luồng song song):
 * - Dừng ngay lập tức mọi luồng khi gặp `429` để chặn bão phạt Token Bucket (`D-028`, vá #24).
 * - Ghi nhận danh sách chỉ số ảnh bị gián đoạn để giao diện hiện nút tải lại chính xác các ảnh thiếu.
 */
export async function runGuestMediaFetchQueue<TBitmap extends { width: number; height: number; close: () => void }>(options: {
  neededIndices: readonly number[];
  concurrency?: number;
  signal: AbortSignal;
  isDisposed: () => boolean;
  hasBitmap: (mediaIndex: number) => boolean;
  fetchBitmap: (mediaIndex: number, signal: AbortSignal) => Promise<TBitmap>;
  onBitmapLoaded: (mediaIndex: number, bitmap: TBitmap) => void;
  onRateLimited: (err: unknown) => void;
  isAuthError: (err: unknown) => boolean;
  onAuthError: (err: unknown) => void;
}): Promise<GuestMediaQueueOutcome> {
  const {
    neededIndices,
    concurrency = GUEST_MEDIA_FETCH_CONCURRENCY,
    signal,
    isDisposed,
    hasBitmap,
    fetchBitmap,
    onBitmapLoaded,
    onRateLimited,
    isAuthError,
    onAuthError,
  } = options;

  const localController = new AbortController();
  const onParentAbort = () => localController.abort();
  if (signal.aborted) {
    localController.abort();
  } else {
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const failedSet = new Set<number>();
  let authErrorReported = false;
  let rateLimitedStop = false;
  let rateLimitMsg: string | null = null;
  let cursor = 0;

  const workerCount = Math.min(concurrency, neededIndices.length);
  const runWorker = async () => {
    while (cursor < neededIndices.length && !localController.signal.aborted && !rateLimitedStop) {
      const mediaIndex = neededIndices[cursor];
      cursor += 1;
      try {
        const bmp = await fetchBitmap(mediaIndex, localController.signal);
        if (isDisposed() || localController.signal.aborted) {
          bmp.close();
          return;
        }
        onBitmapLoaded(mediaIndex, bmp);
      } catch (err) {
        if (isDisposed()) return;
        const status = (err as { status?: number } | null)?.status;
        if (status === 429) {
          rateLimitedStop = true;
          rateLimitMsg =
            err instanceof Error && err.message
              ? err.message
              : 'Tạm giới hạn tốc độ tải minh hoạ. Vui lòng đợi vài giây rồi tải lại.';
          onRateLimited(err);
          failedSet.add(mediaIndex);
          localController.abort();
          return;
        }
        if (isAuthError(err)) {
          if (!authErrorReported) {
            authErrorReported = true;
            localController.abort();
            onAuthError(err);
          }
          return;
        }
        if (!localController.signal.aborted) {
          failedSet.add(mediaIndex);
        }
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    signal.removeEventListener('abort', onParentAbort);
  }

  if (isDisposed() || authErrorReported) {
    return { failedIndices: [], rateLimitedMessage: null, authErrorReported };
  }
  const missingAfterRun = neededIndices.filter((idx) => !hasBitmap(idx));
  if (missingAfterRun.length > 0 && (rateLimitedStop || failedSet.size > 0)) {
    return {
      failedIndices: missingAfterRun,
      rateLimitedMessage: rateLimitMsg,
      authErrorReported: false,
    };
  }
  return { failedIndices: [], rateLimitedMessage: null, authErrorReported: false };
}
