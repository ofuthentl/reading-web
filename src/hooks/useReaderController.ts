import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { ReaderSettings, ReadingProgress, SaveProgressOptions } from '@/types';
import type { ReaderLightboxTarget } from '@/components/ReaderImageLightbox';
import type { ReaderDrawerTab } from '@/components/ReaderTocDrawer';
import { useActiveReadingTimer } from '@/hooks/useActiveReadingTimer';

export interface ImmersiveScrollTracker {
  lastTop: number;
  anchorTop: number;
  direction: -1 | 0 | 1;
}

export type ImmersiveScrollAction = 'hide' | 'show' | 'none';

/**
 * Theo dõi quãng cuộn tích luỹ để bật/tắt `Immersive Mode`:
 * - Giữ điểm neo `anchorTop` cho tới khi đổi chiều cuộn hoặc vượt ngưỡng ẩn (`> 24px`) / hiện (`< -18px`),
 *   giúp Tự động cuộn (`+1–2 px/frame`) và vuốt tay chậm vẫn tự ẩn Header/Footer đúng chuẩn.
 */
export function stepImmersiveScrollTracker(
  tracker: ImmersiveScrollTracker,
  currentTop: number,
  suppressed: boolean,
): ImmersiveScrollAction {
  if (suppressed) {
    tracker.lastTop = currentTop;
    tracker.anchorTop = currentTop;
    tracker.direction = 0;
    return 'none';
  }
  if (currentTop < 48) {
    tracker.lastTop = currentTop;
    tracker.anchorTop = currentTop;
    tracker.direction = 0;
    return 'show';
  }

  const step = currentTop - tracker.lastTop;
  if (step === 0) return 'none';

  const nextDir: -1 | 1 = step > 0 ? 1 : -1;
  if (tracker.direction !== 0 && nextDir !== tracker.direction) {
    tracker.anchorTop = tracker.lastTop;
  }
  tracker.direction = nextDir;
  tracker.lastTop = currentTop;

  const accumulated = currentTop - tracker.anchorTop;
  if (accumulated > 24 && currentTop > 120) {
    tracker.anchorTop = currentTop;
    return 'hide';
  }
  if (accumulated < -18) {
    tracker.anchorTop = currentTop;
    return 'show';
  }
  return 'none';
}

interface UseReaderControllerOptions {
  initialCompleted: boolean;
  completedRef?: MutableRefObject<boolean>;
  settings: ReaderSettings;
  blockCopyShortcuts?: boolean;
  timerEnabled?: boolean;
  fallbackProgress?: ReadingProgress | null;
  onSaveProgress: (progress: ReadingProgress, options?: SaveProgressOptions) => void;
  onPrev: () => void;
  onNext: () => void;
}

/**
 * Điều phối dùng chung cho cả `ReaderView` (`owner`) và `GuestCanvasReader` (`guest`, D-029/D-036):
 * quản lý hàng đợi lưu tiến độ đọc + thời gian đọc chủ động (debounce 600ms, checkpoint 60s,
 * flush `keepalive` khi `pagehide`/đóng sách), ngăn kéo 3 tab, chế độ tự ẩn thanh công cụ
 * (`Immersive Mode`), Lightbox ảnh và phím tắt `M` / `B` / `F` / `←` / `→`.
 */
export function useReaderController({
  initialCompleted,
  completedRef: externalCompletedRef,
  settings,
  blockCopyShortcuts = false,
  timerEnabled = true,
  fallbackProgress = null,
  onSaveProgress,
  onPrev,
  onNext,
}: UseReaderControllerOptions) {
  const [tocOpen, setTocOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<ReaderDrawerTab>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [immersiveHidden, setImmersiveHidden] = useState(false);
  const [lightboxTarget, setLightboxTarget] = useState<ReaderLightboxTarget | null>(null);

  const lastScrollTopRef = useRef(0);
  const immersiveTrackerRef = useRef<ImmersiveScrollTracker>({
    lastTop: 0,
    anchorTop: 0,
    direction: 0,
  });
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgressRef = useRef<ReadingProgress | null>(null);
  const fallbackProgressRef = useRef<ReadingProgress | null>(fallbackProgress);
  const lastSentProgressRef = useRef<ReadingProgress | null>(fallbackProgress);
  const internalCompletedRef = useRef(initialCompleted);
  const completedRef = externalCompletedRef ?? internalCompletedRef;

  fallbackProgressRef.current = fallbackProgress;
  if (fallbackProgress && !lastSentProgressRef.current) {
    lastSentProgressRef.current = fallbackProgress;
  }

  useEffect(() => {
    completedRef.current = initialCompleted;
  }, [completedRef, initialCompleted]);

  const flushRef = useRef<(opts?: { forceTimeFlush?: boolean; keepalive?: boolean }) => void>(
    () => undefined,
  );

  const { consumeDeltaSec, getTotalActiveSec, eyeBreakDue, acknowledgeEyeBreak } =
    useActiveReadingTimer({
      enabled: timerEnabled && !lightboxTarget,
      eyeBreakMinutes: settings.eyeBreakMinutes,
      onAutoCheckpoint: () => flushRef.current({ forceTimeFlush: true }),
      onKeepaliveFlush: () => flushRef.current({ forceTimeFlush: true, keepalive: true }),
    });

  const flushProgress = useCallback(
    (opts?: { forceTimeFlush?: boolean; keepalive?: boolean }) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      // Giữ ngưỡng 5s cho các lượt lưu cuộn debounce nhanh tránh tiêu thụ 1s khi server chưa đủ 1000ms làm mất reading_seconds
      const minSec = opts?.forceTimeFlush || opts?.keepalive ? 1 : 5;
      const deltaSec = consumeDeltaSec(minSec);
      const resolvedFallback = fallbackProgressRef.current ?? lastSentProgressRef.current;
      const target =
        pendingProgressRef.current ??
        (deltaSec > 0 && resolvedFallback
          ? { ...resolvedFallback, completed: completedRef.current, updatedAt: Date.now() }
          : null);

      if (!target) return;
      pendingProgressRef.current = null;
      lastSentProgressRef.current = target;

      const saveOpts: SaveProgressOptions | undefined =
        deltaSec > 0 || opts?.keepalive
          ? {
              ...(deltaSec > 0 ? { readingDeltaSec: deltaSec } : {}),
              ...(opts?.keepalive ? { keepalive: true } : {}),
            }
          : undefined;
      onSaveProgress(target, saveOpts);
    },
    [completedRef, consumeDeltaSec, onSaveProgress],
  );

  flushRef.current = flushProgress;

  const queueProgressSave = useCallback(
    (progress: ReadingProgress, immediate = false) => {
      pendingProgressRef.current = progress;
      lastSentProgressRef.current = progress;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (immediate) flushProgress({ forceTimeFlush: true });
      else saveTimerRef.current = setTimeout(() => flushProgress(), 600);
    },
    [flushProgress],
  );

  useEffect(
    () => () => flushProgress({ forceTimeFlush: true, keepalive: true }),
    [flushProgress],
  );

  const openDrawerTab = useCallback((tab: ReaderDrawerTab) => {
    setSettingsOpen(false);
    setImmersiveHidden(false);
    setDrawerTab(tab);
    setTocOpen(true);
  }, []);

  const updateImmersiveOnScroll = useCallback((currentTop: number, suppressed: boolean) => {
    const tracker = immersiveTrackerRef.current;
    if (lastScrollTopRef.current !== tracker.lastTop) {
      tracker.lastTop = lastScrollTopRef.current;
      tracker.anchorTop = lastScrollTopRef.current;
      tracker.direction = 0;
    }
    const action = stepImmersiveScrollTracker(tracker, currentTop, suppressed);
    lastScrollTopRef.current = tracker.lastTop;
    if (action === 'hide') {
      setImmersiveHidden(true);
      setSettingsOpen(false);
    } else if (action === 'show') {
      setImmersiveHidden(false);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (blockCopyShortcuts && (event.ctrlKey || event.metaKey)) {
        const lowerKey = event.key.toLowerCase();
        // Cho phép khách Copy/Cut bên trong ô nhập bình luận/ghi chú, vẫn chặn Save/Print/ViewSource và Copy ngoài văn bản
        if (['s', 'p', 'u'].includes(lowerKey) || (!isTyping && ['c', 'x'].includes(lowerKey))) {
          event.preventDefault();
          return;
        }
      }

      if (event.key === 'Escape') {
        if (lightboxTarget) setLightboxTarget(null);
        else if (tocOpen) setTocOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (immersiveHidden) setImmersiveHidden(false);
        return;
      }

      if (isTyping || lightboxTarget) return;
      const hasBlockingDialog =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[role="dialog"]:not([data-reader-chrome-dialog])'));
      if (hasBlockingDialog) return;

      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'm') {
          event.preventDefault();
          if (tocOpen && drawerTab === 'toc') setTocOpen(false);
          else openDrawerTab('toc');
          return;
        }
        if (key === 'b') {
          event.preventDefault();
          if (tocOpen && drawerTab === 'bookmarks') setTocOpen(false);
          else openDrawerTab('bookmarks');
          return;
        }
        if (key === 'f') {
          event.preventDefault();
          setTocOpen(false);
          setSettingsOpen(false);
          setImmersiveHidden((prev) => !prev);
          return;
        }
      }

      if (!settings.sideTapNavigation || tocOpen || settingsOpen) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowLeft') onPrev();
      else if (event.key === 'ArrowRight') onNext();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    blockCopyShortcuts,
    drawerTab,
    immersiveHidden,
    lightboxTarget,
    onNext,
    onPrev,
    openDrawerTab,
    settings.sideTapNavigation,
    settingsOpen,
    tocOpen,
  ]);

  return {
    tocOpen,
    setTocOpen,
    drawerTab,
    settingsOpen,
    setSettingsOpen,
    immersiveHidden,
    setImmersiveHidden,
    lightboxTarget,
    setLightboxTarget,
    eyeBreakDue,
    acknowledgeEyeBreak,
    getTotalActiveSec,
    lastScrollTopRef,
    completedRef,
    flushProgress,
    queueProgressSave,
    openDrawerTab,
    updateImmersiveOnScroll,
  };
}
