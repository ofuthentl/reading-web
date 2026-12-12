import { Suspense, lazy } from 'react';
import type {
  AuthRole,
  Book,
  CustomCollection,
  PopularOverrideInfo,
  ReadingProgress,
  ShelfGroup,
  ShelfRatingSummary,
} from '@/types';
import { BookInfoModal } from '@/components/BookInfoModal';
import { ReadingStatsModal } from '@/components/ReadingStatsModal';
import type { BookOpenJumpTarget } from '@/hooks/useBookReader';
import type { ToastType } from '@/hooks/useToast';

const LazyCommandPaletteModal = lazy(() =>
  import('@/components/CommandPaletteModal').then((mod) => ({ default: mod.CommandPaletteModal })),
);
const LazyKeyboardShortcutsModal = lazy(() =>
  import('@/components/KeyboardShortcutsModal').then((mod) => ({
    default: mod.KeyboardShortcutsModal,
  })),
);

export interface Library2DDialogsHostProps {
  inspectedBook: Book | null;
  statsOpen: boolean;
  paletteOpen?: boolean;
  shortcutsOpen?: boolean;
  shortcutsContext?: 'library' | 'reader';
  books: Book[];
  shelves?: readonly ShelfGroup[];
  authors?: readonly string[];
  collections?: readonly CustomCollection[];
  shelfCovers?: Readonly<Record<string, string>>;
  shelfAltTitles?: Readonly<Record<string, string[]>>;
  shelfRatings?: Readonly<Record<string, ShelfRatingSummary>>;
  progress: Record<string, ReadingProgress>;
  popularOverrides?: Readonly<Record<string, PopularOverrideInfo>>;
  planToReadBookIds?: ReadonlySet<string>;
  sessionRole?: AuthRole;
  dailyGoalMinutes?: number;
  onChangeDailyGoalMinutes?: (nextMinutes: number) => void;
  onCloseInspect: () => void;
  onCloseStats: () => void;
  onClosePalette?: () => void;
  onCloseShortcuts?: () => void;
  onOpenStats?: () => void;
  onOpenBook: (book: Book, jumpTarget?: BookOpenJumpTarget) => void;
  onJumpToShelf: (shelfKey: string) => void;
  onSelectAuthor?: (authorName: string) => void;
  onSelectCollection?: (collectionId: string) => void;
  onCycleTheme?: () => void;
  onUploadClick?: () => void;
  onMarkCompleted: (book: Book) => void;
  onStartReread?: (book: Book) => void;
  onResetProgress: (book: Book) => void;
  onTogglePlanToReadBook?: (book: Book, nextPlanToRead: boolean) => void;
  onEditBook?: (book: Book) => void;
  onManageBookAccess?: (book: Book) => void;
  onPopularOverridesChanged?: (
    popularOverrides: Record<string, PopularOverrideInfo>,
    weeklyPopular: string[],
  ) => void;
  onOpenLibraryHealth?: () => void;
  onOpenCacheManager?: () => void;
  onApiError?: (err: unknown, fallbackMessage: string) => void;
  onNotify?: (message: string, type?: ToastType) => void;
}

export function Library2DDialogsHost({
  inspectedBook,
  statsOpen,
  paletteOpen = false,
  shortcutsOpen = false,
  shortcutsContext = 'library',
  books,
  shelves = [],
  authors = [],
  collections = [],
  shelfCovers,
  shelfAltTitles,
  shelfRatings,
  progress,
  popularOverrides,
  planToReadBookIds,
  sessionRole = 'owner',
  dailyGoalMinutes,
  onChangeDailyGoalMinutes,
  onCloseInspect,
  onCloseStats,
  onClosePalette,
  onCloseShortcuts,
  onOpenStats,
  onOpenBook,
  onJumpToShelf,
  onSelectAuthor,
  onSelectCollection,
  onCycleTheme,
  onUploadClick,
  onMarkCompleted,
  onStartReread,
  onResetProgress,
  onTogglePlanToReadBook,
  onEditBook,
  onManageBookAccess,
  onPopularOverridesChanged,
  onOpenLibraryHealth,
  onOpenCacheManager,
  onApiError,
  onNotify,
}: Library2DDialogsHostProps) {
  return (
    <>
      <BookInfoModal
        book={inspectedBook}
        progress={inspectedBook ? progress[inspectedBook.id] : undefined}
        isPlanToRead={Boolean(inspectedBook && planToReadBookIds?.has(inspectedBook.id))}
        sessionRole={sessionRole}
        popularOverride={
          sessionRole === 'owner' && inspectedBook ? popularOverrides?.[inspectedBook.id] : undefined
        }
        allBookIds={sessionRole === 'owner' ? books.map((b) => b.id) : undefined}
        onClose={onCloseInspect}
        onOpenBook={onOpenBook}
        onJumpToShelf={onJumpToShelf}
        onSelectAuthor={onSelectAuthor}
        onMarkCompleted={onMarkCompleted}
        onStartReread={onStartReread}
        onResetProgress={onResetProgress}
        onTogglePlanToRead={onTogglePlanToReadBook}
        onEditBook={onEditBook}
        onManageBookAccess={onManageBookAccess}
        onPopularOverridesChanged={sessionRole === 'owner' ? onPopularOverridesChanged : undefined}
        onApiError={onApiError}
        onNotify={onNotify}
      />

      <ReadingStatsModal
        open={statsOpen}
        books={books}
        progress={progress}
        shelfCovers={shelfCovers}
        sessionRole={sessionRole}
        dailyGoalMinutes={dailyGoalMinutes}
        onChangeDailyGoalMinutes={onChangeDailyGoalMinutes}
        onClose={onCloseStats}
        onOpenBook={onOpenBook}
        onOpenCacheManager={onOpenCacheManager}
        onApiError={onApiError}
      />

      {paletteOpen && onClosePalette && (
        <Suspense fallback={null}>
          <LazyCommandPaletteModal
            open={paletteOpen}
            sessionRole={sessionRole}
            shelves={shelves}
            books={books}
            authors={authors}
            collections={collections}
            shelfAltTitles={shelfAltTitles}
            shelfRatings={shelfRatings}
            onClose={onClosePalette}
            onJumpToShelf={onJumpToShelf}
            onOpenBook={onOpenBook}
            onSelectAuthor={(author) => onSelectAuthor?.(author)}
            onSelectCollection={(colId) => onSelectCollection?.(colId)}
            onCycleTheme={() => onCycleTheme?.()}
            onOpenStats={() => onOpenStats?.()}
            onOpenLibraryHealth={onOpenLibraryHealth}
            onOpenCacheManager={onOpenCacheManager}
            onUploadClick={onUploadClick}
            onApiError={onApiError}
          />
        </Suspense>
      )}
      {shortcutsOpen && onCloseShortcuts && (
        <Suspense fallback={null}>
          <LazyKeyboardShortcutsModal
            open={shortcutsOpen}
            context={shortcutsContext}
            onClose={onCloseShortcuts}
          />
        </Suspense>
      )}
    </>
  );
}
