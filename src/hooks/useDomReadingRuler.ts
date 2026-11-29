import { useEffect, useRef } from 'react';

const FOCUSABLE_BLOCK_SELECTOR = 'p, blockquote, li, h1, h2, h3, h4, table, figure';

export interface VerticalBounds {
  top: number;
  bottom: number;
}

/**
 * Tìm các chỉ số khối giao với dải tiêu điểm `[bandTop, bandBottom]` bằng tìm kiếm nhị phân `O(log N)`:
 * - Tránh gọi `getBoundingClientRect()` lên hàng trăm thẻ `<p>` mỗi frame cuộn trên iOS WebKit.
 * - Nếu không có khối nào cắt dải, trả về 1 khối gần tâm dải nhất.
 */
export function selectRulerFocusIndices(
  count: number,
  getBounds: (index: number) => VerticalBounds,
  bandTop: number,
  bandBottom: number,
): number[] {
  if (count <= 0) return [];

  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (getBounds(mid).bottom < bandTop) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const matched: number[] = [];
  for (let i = lo; i < count; i += 1) {
    const b = getBounds(i);
    if (b.top > bandBottom) break;
    if (b.bottom >= bandTop && b.top <= bandBottom) {
      matched.push(i);
    }
  }
  if (matched.length > 0) return matched;

  const midY = (bandTop + bandBottom) / 2;
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of [lo - 1, lo]) {
    if (candidate < 0 || candidate >= count) continue;
    const b = getBounds(candidate);
    const dist = Math.abs((b.top + b.bottom) / 2 - midY);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = candidate;
    }
  }
  return bestIdx >= 0 ? [bestIdx] : [];
}

/**
 * Thanh Dẫn Mắt (Reading Ruler / Focus Paragraph) cho trình đọc DOM (`ReaderView`):
 * - Cache danh sách khối cấp cao nhất 1 lần theo chương/nội dung và tìm nhị phân `O(log N)` mỗi frame cuộn.
 * - Chỉ cập nhật `classList` theo tập chênh lệch (`prevFocused`), không ép repaint toàn bộ chương.
 */
export function useDomReadingRuler(options: {
  enabled: boolean;
  isPaginated: boolean;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
  chapterId: string | undefined;
  contentKey?: string | number;
}) {
  const { enabled, isPaginated, scrollContainerRef, chapterId, contentKey } = options;
  const prevFocusedRef = useRef<Set<HTMLElement>>(new Set());

  useEffect(() => {
    const container = scrollContainerRef.current;
    const clearAll = (root: Element | null) => {
      root?.classList.remove('reader-ruler-active');
      for (const el of prevFocusedRef.current) {
        el.classList.remove('reader-ruler-focus');
      }
      prevFocusedRef.current.clear();
    };

    if (!container) return;
    const contentRoot = container.querySelector('.reading-content');
    if (!contentRoot || !enabled || isPaginated) {
      clearAll(contentRoot);
      if (contentRoot) {
        contentRoot
          .querySelectorAll<HTMLElement>('.reader-ruler-focus')
          .forEach((el) => el.classList.remove('reader-ruler-focus'));
      }
      return;
    }

    const blocks = Array.from(
      contentRoot.querySelectorAll<HTMLElement>(FOCUSABLE_BLOCK_SELECTOR),
    ).filter((block) => !block.parentElement?.closest(FOCUSABLE_BLOCK_SELECTOR));

    if (blocks.length === 0) {
      clearAll(contentRoot);
      return;
    }

    contentRoot.classList.add('reader-ruler-active');

    const updateDomFocus = () => {
      const rect = container.getBoundingClientRect();
      if (rect.height <= 0) return;

      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const nearTop = container.scrollTop <= 48;
      const nearBottom = maxScroll <= 0 || container.scrollTop >= maxScroll - 64;

      const bandTop = nearTop ? rect.top : rect.top + rect.height * 0.28;
      const bandBottom = nearBottom ? rect.bottom : rect.top + rect.height * 0.62;

      const nextIndices = selectRulerFocusIndices(
        blocks.length,
        (idx) => blocks[idx].getBoundingClientRect(),
        bandTop,
        bandBottom,
      );

      const nextFocused = new Set<HTMLElement>();
      for (const idx of nextIndices) {
        const block = blocks[idx];
        nextFocused.add(block);
        if (!prevFocusedRef.current.has(block)) {
          block.classList.add('reader-ruler-focus');
        }
      }
      for (const prevBlock of prevFocusedRef.current) {
        if (!nextFocused.has(prevBlock)) {
          prevBlock.classList.remove('reader-ruler-focus');
        }
      }
      prevFocusedRef.current = nextFocused;
    };

    updateDomFocus();
    const raf = window.requestAnimationFrame(updateDomFocus);

    let scrollRaf = 0;
    const onScroll = () => {
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0;
        updateDomFocus();
      });
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      container.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      clearAll(contentRoot);
    };
  }, [chapterId, contentKey, enabled, isPaginated, scrollContainerRef]);
}
