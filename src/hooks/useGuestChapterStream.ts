import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuestChapterPayload, GuestTocItem } from '@/types';
import { isAuthError } from '@/lib/api';
import {
  GUEST_MEDIA_FETCH_CONCURRENCY,
  GUEST_PREFETCH_MIN_REMAINING_TOKENS,
  GUEST_PREFETCH_RATE_LIMIT_COOLDOWN_MS,
  GUEST_PREFETCH_RATIO_THRESHOLD,
  type GuestPrefetchGuardInput,
  computeRateLimitCooldownUntil,
  evictExcessGuestBitmaps,
  mergeImageSizeEntries,
  putChapterInRamCache,
  resolveGuestUnlockedInitialProgress,
  runGuestMediaFetchQueue,
  shouldPrefetchNextGuestChapter,
} from '@/lib/guestChapterStreamHelpers';
import {
  type GuestInitialChapterRateLimitInfo,
  fetchGuestChapterDecrypted,
  fetchGuestMediaBitmap,
} from '@/lib/guestCrypto';

export {
  GUEST_PREFETCH_MIN_REMAINING_TOKENS,
  GUEST_PREFETCH_RATE_LIMIT_COOLDOWN_MS,
  GUEST_PREFETCH_RATIO_THRESHOLD,
  type GuestPrefetchGuardInput,
  resolveGuestUnlockedInitialProgress,
  shouldPrefetchNextGuestChapter,
};

interface InFlightChapterEntry {
  promise: Promise<GuestChapterPayload>;
  controller: AbortController;
}

interface UseGuestChapterStreamOptions {
  bookId: string;
  chapterIndex: number;
  tocChapters?: readonly GuestTocItem[];
  scrollRatio?: number;
  isChapterLocked?: boolean;
  initialChapter?: { chapterIndex: number; data: GuestChapterPayload };
  initialChapterRateLimited?: GuestInitialChapterRateLimitInfo;
  initialRateLimitRemaining?: number;
  onApiError: (err: unknown, fallbackMessage: string) => void;
}

export function useGuestChapterStream({
  bookId,
  chapterIndex,
  tocChapters = [],
  scrollRatio = 0,
  isChapterLocked = false,
  initialChapter,
  initialChapterRateLimited,
  initialRateLimitRemaining,
  onApiError,
}: UseGuestChapterStreamOptions) {
  const preseededForCurrent =
    !isChapterLocked && initialChapter && initialChapter.chapterIndex === chapterIndex
      ? initialChapter.data
      : null;
  const initialRateLimitedError =
    !isChapterLocked && !preseededForCurrent && initialChapterRateLimited
      ? initialChapterRateLimited.message
      : null;

  const [streamState, setStreamState] = useState<{
    key: string;
    chapterData: GuestChapterPayload | null;
    loadingChapter: boolean;
    chapterError: string | null;
    chapterLocked: boolean;
  }>(() => ({
    key: `${bookId}:${chapterIndex}`,
    chapterData: preseededForCurrent,
    loadingChapter: !isChapterLocked && !preseededForCurrent && !initialRateLimitedError,
    chapterError: initialRateLimitedError,
    chapterLocked: isChapterLocked,
  }));
  const [retryNonce, setRetryNonce] = useState(0);
  const [mediaRetryNonce, setMediaRetryNonce] = useState(0);
  const [failedMediaIndices, setFailedMediaIndices] = useState<number[]>([]);
  const [mediaRateLimitedMessage, setMediaRateLimitedMessage] = useState<string | null>(null);
  const [imageSizes, setImageSizes] = useState<Map<number, { width: number; height: number }>>(
    () => new Map(),
  );

  const cacheBookIdRef = useRef(bookId);
  const activeChapterIndexRef = useRef(chapterIndex);
  activeChapterIndexRef.current = chapterIndex;
  const chapterCacheRef = useRef<Map<number, GuestChapterPayload> | null>(null);
  if (!chapterCacheRef.current) {
    const initialMap = new Map<number, GuestChapterPayload>();
    if (initialChapter) {
      initialMap.set(initialChapter.chapterIndex, initialChapter.data);
    }
    chapterCacheRef.current = initialMap;
  }
  const bitmapsRef = useRef<Map<number, ImageBitmap>>(new Map());
  const inFlightChaptersRef = useRef<Map<number, InFlightChapterEntry>>(new Map());
  const rateLimitCooldownUntilRef = useRef(
    initialChapterRateLimited
      ? computeRateLimitCooldownUntil(null, Date.now(), initialChapterRateLimited.retryAfterSec)
      : 0,
  );
  const remainingRateLimitTokensRef = useRef<number | null>(
    typeof initialRateLimitRemaining === 'number'
      ? initialRateLimitRemaining
      : initialChapterRateLimited
        ? 0
        : null,
  );
  const consumedInitialRateLimitKeyRef = useRef<string | null>(null);
  const initialMountKeyRef = useRef(`${bookId}:${chapterIndex}`);
  const attemptedPrefetchKeyRef = useRef<string | null>(null);

  const handleRateLimitRemaining = useCallback((remainingTokens: number) => {
    remainingRateLimitTokensRef.current = remainingTokens;
  }, []);

  const startOrReuseChapterRequest = useCallback(
    (targetBookId: string, targetIdx: number): InFlightChapterEntry => {
      const existing = inFlightChaptersRef.current.get(targetIdx);
      if (existing && !existing.controller.signal.aborted && cacheBookIdRef.current === targetBookId) {
        return existing;
      }
      const controller = new AbortController();
      const promise = fetchGuestChapterDecrypted(
        targetBookId,
        targetIdx,
        controller.signal,
        handleRateLimitRemaining,
      )
        .then((decrypted) => {
          if (!controller.signal.aborted && cacheBookIdRef.current === targetBookId) {
            putChapterInRamCache(
              chapterCacheRef.current!,
              targetIdx,
              decrypted,
              activeChapterIndexRef.current,
            );
          }
          return decrypted;
        })
        .finally(() => {
          const cur = inFlightChaptersRef.current.get(targetIdx);
          if (cur?.controller === controller) {
            inFlightChaptersRef.current.delete(targetIdx);
          }
        });
      const entry: InFlightChapterEntry = { promise, controller };
      inFlightChaptersRef.current.set(targetIdx, entry);
      return entry;
    },
    [handleRateLimitRemaining],
  );

  const currentKey = `${bookId}:${chapterIndex}`;
  const isSameCacheBook = cacheBookIdRef.current === bookId;
  const isStaleState = streamState.key !== currentKey;
  const cachedForCurrent =
    !isChapterLocked && isSameCacheBook
      ? (chapterCacheRef.current.get(chapterIndex) ?? preseededForCurrent)
      : preseededForCurrent;
  const effectiveChapterData = isChapterLocked
    ? null
    : isStaleState
      ? cachedForCurrent
      : streamState.chapterData;
  const effectiveLoadingChapter = isChapterLocked
    ? false
    : isStaleState
      ? !cachedForCurrent
      : streamState.loadingChapter;
  const effectiveChapterError = isChapterLocked || isStaleState ? null : streamState.chapterError;
  const effectiveChapterLocked = isChapterLocked || (!isStaleState && streamState.chapterLocked);

  // Thu hồi toàn bộ chương RAM, huỷ request đang bay & đóng sạch ImageBitmap khi đổi/đóng sách
  useEffect(() => {
    cacheBookIdRef.current = bookId;
    const cacheMap = chapterCacheRef.current!;
    const bitmapMap = bitmapsRef.current;
    const inFlightMap = inFlightChaptersRef.current;
    setImageSizes(new Map());
    setFailedMediaIndices([]);
    setMediaRateLimitedMessage(null);
    return () => {
      for (const entry of inFlightMap.values()) {
        entry.controller.abort();
      }
      inFlightMap.clear();
      cacheMap.clear();
      for (const bmp of bitmapMap.values()) {
        bmp.close();
      }
      bitmapMap.clear();
    };
  }, [bookId]);

  // Nạp & giải mã chương hiện tại (ưu tiên cache RAM & tái sử dụng promise prefetch đang bay — vá #7 & #8)
  useEffect(() => {
    const reqKey = `${bookId}:${chapterIndex}`;
    const inFlightMap = inFlightChaptersRef.current;
    // Huỷ mọi request đang bay KHÔNG phải chương đích hiện tại (giữ nguyên gói prefetch đúng chương đích)
    for (const [idx, entry] of Array.from(inFlightMap.entries())) {
      if (idx !== chapterIndex) {
        entry.controller.abort();
        inFlightMap.delete(idx);
      }
    }

    if (isChapterLocked) {
      setStreamState({
        key: reqKey,
        chapterData: null,
        loadingChapter: false,
        chapterError: null,
        chapterLocked: true,
      });
      return;
    }

    const cache = chapterCacheRef.current!;
    if (initialChapter && !cache.has(initialChapter.chapterIndex)) {
      cache.set(initialChapter.chapterIndex, initialChapter.data);
    }

    const cached = cache.get(chapterIndex);
    if (cached) {
      putChapterInRamCache(cache, chapterIndex, cached, chapterIndex);
      setStreamState({
        key: reqKey,
        chapterData: cached,
        loadingChapter: false,
        chapterError: null,
        chapterLocked: false,
      });
      return;
    }

    // Lỗi #7: nếu /toc?includeChapter đã báo 429 cho chương mở đầu, hiện lỗi ngay — KHÔNG gọi đúp /chapters/:idx
    if (
      retryNonce === 0 &&
      initialChapterRateLimited &&
      reqKey === initialMountKeyRef.current &&
      consumedInitialRateLimitKeyRef.current !== reqKey
    ) {
      consumedInitialRateLimitKeyRef.current = reqKey;
      rateLimitCooldownUntilRef.current = Math.max(
        rateLimitCooldownUntilRef.current,
        computeRateLimitCooldownUntil(null, Date.now(), initialChapterRateLimited.retryAfterSec),
      );
      remainingRateLimitTokensRef.current = 0;
      setStreamState({
        key: reqKey,
        chapterData: null,
        loadingChapter: false,
        chapterError: initialChapterRateLimited.message,
        chapterLocked: false,
      });
      return;
    }

    let cancelled = false;
    setStreamState({
      key: reqKey,
      chapterData: null,
      loadingChapter: true,
      chapterError: null,
      chapterLocked: false,
    });

    const entry = startOrReuseChapterRequest(bookId, chapterIndex);
    void entry.promise
      .then((decrypted) => {
        if (cancelled) return;
        setStreamState({
          key: reqKey,
          chapterData: decrypted,
          loadingChapter: false,
          chapterError: null,
          chapterLocked: false,
        });
      })
      .catch((err: unknown) => {
        if (cancelled || entry.controller.signal.aborted) return;
        if (isAuthError(err)) {
          onApiError(err, 'Phiên truy cập đã hết hiệu lực.');
          return;
        }
        const status = (err as { status?: number } | null)?.status;
        if (status === 429) {
          rateLimitCooldownUntilRef.current = Math.max(
            rateLimitCooldownUntilRef.current,
            computeRateLimitCooldownUntil(err, Date.now()),
          );
          remainingRateLimitTokensRef.current = 0;
        }
        if (status === 403) {
          setStreamState({
            key: reqKey,
            chapterData: null,
            loadingChapter: false,
            chapterError: null,
            chapterLocked: true,
          });
          return;
        }
        setStreamState({
          key: reqKey,
          chapterData: null,
          loadingChapter: false,
          chapterError: err instanceof Error ? err.message : 'Không thể tải nội dung chương.',
          chapterLocked: false,
        });
      });

    return () => {
      cancelled = true;
      if (activeChapterIndexRef.current !== chapterIndex) {
        const cur = inFlightMap.get(chapterIndex);
        if (cur === entry) {
          cur.controller.abort();
          inFlightMap.delete(chapterIndex);
        }
      }
    };
  }, [
    bookId,
    chapterIndex,
    initialChapter,
    initialChapterRateLimited,
    isChapterLocked,
    onApiError,
    retryNonce,
    startOrReuseChapterRequest,
  ]);

  // Đặt lại cờ prefetch khi đổi chương hoặc đổi sách (không abort gói prefetch đúng chương đích kế tiếp — vá #8)
  useEffect(() => {
    attemptedPrefetchKeyRef.current = null;
  }, [bookId, chapterIndex]);

  // Tải trước ngầm đúng 1 chương kế khi qua >= 78% và X-RateLimit-Remaining >= 2.0 (D-028, vá #7 & #8)
  useEffect(() => {
    const cache = chapterCacheRef.current;
    if (!cache || cacheBookIdRef.current !== bookId) return;
    const candidateNextIndex = chapterIndex + 1;
    const targetKey = `${bookId}:${chapterIndex}->${candidateNextIndex}`;

    const nextIndex = shouldPrefetchNextGuestChapter({
      chapterIndex,
      scrollRatio,
      tocChapters,
      isCurrentChapterLocked: effectiveChapterLocked,
      isLoadingCurrentChapter: effectiveLoadingChapter,
      hasCurrentChapterError: Boolean(effectiveChapterError),
      hasCurrentChapterData: Boolean(effectiveChapterData),
      isNextChapterCached: cache.has(candidateNextIndex),
      isNextChapterInFlight: inFlightChaptersRef.current.has(candidateNextIndex),
      nowMs: Date.now(),
      rateLimitCooldownUntilMs: rateLimitCooldownUntilRef.current,
      alreadyAttemptedForTarget: attemptedPrefetchKeyRef.current === targetKey,
      remainingRateLimitTokens: remainingRateLimitTokensRef.current,
    });
    if (nextIndex === null) return;

    attemptedPrefetchKeyRef.current = targetKey;
    const entry = startOrReuseChapterRequest(bookId, nextIndex);
    void entry.promise.catch((err: unknown) => {
      if (entry.controller.signal.aborted) return;
      if (isAuthError(err)) {
        onApiError(err, 'Phiên truy cập đã hết hiệu lực.');
        return;
      }
      const status = (err as { status?: number } | null)?.status;
      if (status === 429) {
        rateLimitCooldownUntilRef.current = Math.max(
          rateLimitCooldownUntilRef.current,
          computeRateLimitCooldownUntil(err, Date.now()),
        );
        remainingRateLimitTokensRef.current = 0;
      }
    });
  }, [
    bookId,
    chapterIndex,
    effectiveChapterData,
    effectiveChapterError,
    effectiveChapterLocked,
    effectiveLoadingChapter,
    onApiError,
    scrollRatio,
    startOrReuseChapterRequest,
    tocChapters,
  ]);

  // Nạp & giải mã ảnh minh hoạ sang ImageBitmap (dừng ngay khi gặp 429 chống bão lỗi + hỗ trợ tải lại — vá #24)
  useEffect(() => {
    setFailedMediaIndices([]);
    setMediaRateLimitedMessage(null);
    if (!effectiveChapterData) return;

    const activeMediaIndices = Array.from(
      new Set(
        effectiveChapterData.blocks
          .filter((b): b is Extract<typeof b, { kind: 'img' }> => b.kind === 'img')
          .map((b) => b.mediaIndex),
      ),
    );
    const activeMediaSet = new Set(activeMediaIndices);
    const bitmapMap = bitmapsRef.current;

    const cachedSizes: Array<[number, { width: number; height: number }]> = [];
    for (const idx of activeMediaIndices) {
      const existing = bitmapMap.get(idx);
      if (existing) {
        bitmapMap.delete(idx);
        bitmapMap.set(idx, existing);
        if (existing.width > 0 && existing.height > 0) {
          cachedSizes.push([idx, { width: existing.width, height: existing.height }]);
        }
      }
    }
    if (cachedSizes.length > 0) {
      setImageSizes((prev) => mergeImageSizeEntries(prev, cachedSizes));
    }

    const neededIndices = activeMediaIndices.filter((idx) => !bitmapMap.has(idx));
    if (neededIndices.length === 0) return;

    const controller = new AbortController();
    const pendingSizes = new Map<number, { width: number; height: number }>();
    let flushRaf = 0;
    let effectDisposed = false;

    const scheduleFlushSizes = () => {
      if (flushRaf) return;
      flushRaf = requestAnimationFrame(() => {
        flushRaf = 0;
        if (pendingSizes.size === 0 || effectDisposed) return;
        const batch = Array.from(pendingSizes.entries());
        pendingSizes.clear();
        setImageSizes((prev) => mergeImageSizeEntries(prev, batch));
      });
    };

    void runGuestMediaFetchQueue({
      neededIndices,
      concurrency: GUEST_MEDIA_FETCH_CONCURRENCY,
      signal: controller.signal,
      isDisposed: () => effectDisposed,
      hasBitmap: (idx) => bitmapMap.has(idx),
      fetchBitmap: (idx, sig) =>
        fetchGuestMediaBitmap(bookId, idx, sig, handleRateLimitRemaining),
      onBitmapLoaded: (idx, bmp) => {
        evictExcessGuestBitmaps(bitmapMap, activeMediaSet);
        bitmapMap.set(idx, bmp);
        pendingSizes.set(idx, { width: bmp.width, height: bmp.height });
        scheduleFlushSizes();
      },
      onRateLimited: (err) => {
        rateLimitCooldownUntilRef.current = Math.max(
          rateLimitCooldownUntilRef.current,
          computeRateLimitCooldownUntil(err, Date.now()),
        );
        remainingRateLimitTokensRef.current = 0;
      },
      isAuthError,
      onAuthError: (err) => onApiError(err, 'Phiên truy cập đã hết hiệu lực.'),
    }).then((outcome) => {
      if (!effectDisposed && outcome.failedIndices.length > 0) {
        setFailedMediaIndices(outcome.failedIndices);
        setMediaRateLimitedMessage(outcome.rateLimitedMessage);
      }
    });

    return () => {
      effectDisposed = true;
      controller.abort();
      if (flushRaf) cancelAnimationFrame(flushRaf);
    };
  }, [bookId, effectiveChapterData, handleRateLimitRemaining, mediaRetryNonce, onApiError]);

  const retryChapter = useCallback(() => setRetryNonce((n) => n + 1), []);
  const retryFailedMedia = useCallback(() => setMediaRetryNonce((n) => n + 1), []);

  return {
    chapterData: effectiveChapterData,
    loadingChapter: effectiveLoadingChapter,
    chapterError: effectiveChapterError,
    chapterLocked: effectiveChapterLocked,
    failedMediaIndices,
    mediaRateLimitedMessage,
    imageSizes,
    bitmapsRef,
    retryChapter,
    retryFailedMedia,
  };
}
