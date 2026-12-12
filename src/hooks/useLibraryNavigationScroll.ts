import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryTab } from '@/types';
import { runWithViewTransition } from '@/hooks/useCardReveal';

export const LIBRARY_TAB_STORAGE_KEY = 'ofu-library-active-tab';

function readStoredLibraryTab(): LibraryTab {
  try {
    const raw = localStorage.getItem(LIBRARY_TAB_STORAGE_KEY);
    if (raw === 'library' || raw === 'support') return raw;
    return 'home';
  } catch {
    return 'home';
  }
}

export function writeStoredLibraryTab(tab: LibraryTab): void {
  try {
    localStorage.setItem(LIBRARY_TAB_STORAGE_KEY, tab);
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function scrollWindowToTop(): void {
  if (typeof window === 'undefined') return;
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.scrollTop = 0;
  }
}

export interface LibraryNavigationScrollOptions {
  onClearSelectionState: () => void;
}

export function useLibraryNavigationScroll({
  onClearSelectionState,
}: LibraryNavigationScrollOptions) {
  const [activeTab, setActiveTabState] = useState<LibraryTab>(readStoredLibraryTab);
  const [openedLibraryShelfKey, setOpenedLibraryShelfKey] = useState<string | null>(null);

  const catalogScrollYRef = useRef(0);
  const pendingScrollActionRef = useRef<'top' | 'restore-catalog' | null>(null);
  const activeTabRef = useRef<LibraryTab>(activeTab);
  activeTabRef.current = activeTab;
  const openedShelfKeyRef = useRef<string | null>(openedLibraryShelfKey);
  openedShelfKeyRef.current = openedLibraryShelfKey;

  useLayoutEffect(() => {
    const action = pendingScrollActionRef.current;
    if (!action) return;
    pendingScrollActionRef.current = null;
    if (action === 'top') {
      scrollWindowToTop();
      return;
    }
    const targetY = catalogScrollYRef.current;
    catalogScrollYRef.current = 0;
    if (typeof window === 'undefined') return;
    if (targetY <= 0) {
      scrollWindowToTop();
      return;
    }
    const frameId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, left: 0, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeTab, openedLibraryShelfKey]);

  const setActiveTab = useCallback(
    (tab: LibraryTab) => {
      catalogScrollYRef.current = 0;
      pendingScrollActionRef.current = 'top';
      setActiveTabState((prevTab) => {
        if (prevTab === tab && openedShelfKeyRef.current === null) {
          pendingScrollActionRef.current = null;
          scrollWindowToTop();
        }
        return tab;
      });
      writeStoredLibraryTab(tab);
      setOpenedLibraryShelfKey(null);
      onClearSelectionState();
    },
    [onClearSelectionState],
  );

  const openLibraryShelf = useCallback(
    (shelfKey: string) => {
      if (
        activeTabRef.current === 'library' &&
        openedShelfKeyRef.current === null &&
        typeof window !== 'undefined'
      ) {
        catalogScrollYRef.current = Math.max(
          0,
          window.scrollY || document.documentElement?.scrollTop || 0,
        );
      } else if (activeTabRef.current !== 'library') {
        catalogScrollYRef.current = 0;
      }
      if (openedShelfKeyRef.current === shelfKey) {
        pendingScrollActionRef.current = null;
        scrollWindowToTop();
        return;
      }
      pendingScrollActionRef.current = 'top';
      runWithViewTransition(() => {
        setOpenedLibraryShelfKey(shelfKey);
        onClearSelectionState();
      });
    },
    [onClearSelectionState],
  );

  const closeLibraryShelf = useCallback(() => {
    if (openedShelfKeyRef.current === null) return;
    pendingScrollActionRef.current = catalogScrollYRef.current > 0 ? 'restore-catalog' : 'top';
    runWithViewTransition(() => {
      setOpenedLibraryShelfKey(null);
      onClearSelectionState();
    });
  }, [onClearSelectionState]);

  const jumpToLibraryCatalogTop = useCallback(() => {
    catalogScrollYRef.current = 0;
    pendingScrollActionRef.current = null;
    setActiveTabState('library');
    writeStoredLibraryTab('library');
    setOpenedLibraryShelfKey(null);
    onClearSelectionState();
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [onClearSelectionState]);

  return {
    activeTab,
    openedLibraryShelfKey,
    setOpenedLibraryShelfKey,
    setActiveTab,
    openLibraryShelf,
    closeLibraryShelf,
    jumpToLibraryCatalogTop,
  };
}
