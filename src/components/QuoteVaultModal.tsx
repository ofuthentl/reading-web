import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  Download,
  Highlighter,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AuthRole, Book, HighlightColor, LibraryHighlightItem } from '@/types';
import { ModalShell } from '@/components/ModalShell';
import { isAuthError } from '@/lib/authSession';
import {
  HIGHLIGHT_COLOR_OPTIONS,
  deleteBookHighlight,
  fetchAllLibraryHighlights,
} from '@/lib/highlightsApi';
import { normalizeSearchText } from '@/lib/libraryFiltering';

export interface QuoteVaultModalProps {
  open: boolean;
  books: readonly Book[];
  sessionRole?: AuthRole;
  onClose: () => void;
  onOpenHighlightBook?: (book: Book, chapterIndex: number, scrollRatio: number) => void;
  onDeletedHighlight?: (highlightId: string, bookId: string) => void;
  onApiError?: (err: unknown, fallbackMessage: string) => void;
}

export function QuoteVaultModal({
  open,
  books,
  sessionRole = 'owner',
  onClose,
  onOpenHighlightBook,
  onDeletedHighlight,
  onApiError,
}: QuoteVaultModalProps) {
  const [items, setItems] = useState<LibraryHighlightItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set());
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const protectCopy = sessionRole === 'guest';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setDeleteError(null);
    fetchAllLibraryHighlights(books, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted && mountedRef.current) setItems(list);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (isAuthError(err)) {
          onApiError?.(err, 'Phiên đăng nhập đã hết hạn.');
          return;
        }
        if (mountedRef.current) setItems([]);
      })
      .finally(() => {
        if (!controller.signal.aborted && mountedRef.current) setLoading(false);
      });
    return () => controller.abort();
  }, [books, onApiError, open]);

  const booksById = useMemo(() => {
    const map = new Map<string, Book>();
    for (const b of books) map.set(b.id, b);
    return map;
  }, [books]);

  const { groupedByShelf, filteredCount } = useMemo(() => {
    const normQ = normalizeSearchText(query);
    const filtered = items.filter((item) => {
      if (colorFilter !== 'all' && item.color !== colorFilter) return false;
      if (!normQ) return true;
      const haystack = normalizeSearchText(
        `${item.quoteText} ${item.note || ''} ${item.bookTitle} ${item.shelf} ${item.chapterTitle || ''}`,
      );
      return haystack.includes(normQ);
    });

    const groups = new Map<string, LibraryHighlightItem[]>();
    for (const hl of filtered) {
      const shelfName = hl.shelf || 'Kho chưa phân loại';
      const arr = groups.get(shelfName) || [];
      arr.push(hl);
      groups.set(shelfName, arr);
    }
    return {
      groupedByShelf: Array.from(groups.entries()),
      filteredCount: filtered.length,
    };
  }, [colorFilter, items, query]);

  const isFiltered = Boolean(query.trim()) || colorFilter !== 'all';

  const handleDelete = async (hl: LibraryHighlightItem) => {
    if (deletingIdsRef.current.has(hl.id)) return;
    deletingIdsRef.current.add(hl.id);
    setDeletingIds(new Set(deletingIdsRef.current));
    setDeleteError(null);
    try {
      await deleteBookHighlight(hl.id, hl.bookId);
      if (!mountedRef.current) return;
      setItems((prev) => prev.filter((it) => it.id !== hl.id));
      onDeletedHighlight?.(hl.id, hl.bookId);
    } catch (err) {
      if (isAuthError(err)) {
        onApiError?.(err, 'Phiên đăng nhập đã hết hạn.');
        return;
      }
      if (!mountedRef.current) return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể xoá trích dẫn. Vui lòng thử lại.';
      setDeleteError(msg);
    } finally {
      deletingIdsRef.current.delete(hl.id);
      if (mountedRef.current) {
        setDeletingIds(new Set(deletingIdsRef.current));
      }
    }
  };

  if (!open) return null;
  const allowInputClipboard = (target: EventTarget | null) =>
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel="Kho trích dẫn"
      zIndexClass="z-[66]"
      backdropClassName="items-center justify-center p-3 sm:p-5"
      panelClassName={`flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl ${
        protectCopy ? 'select-none' : ''
      }`}
      onCopy={
        protectCopy
          ? (e) => {
              if (!allowInputClipboard(e.target)) e.preventDefault();
            }
          : undefined
      }
      onContextMenu={
        protectCopy
          ? (e) => {
              if (!allowInputClipboard(e.target)) e.preventDefault();
            }
          : undefined
      }
    >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <BookMarked className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold">Kho trích dẫn cá nhân</h2>
              <p className="text-xs text-ink-muted">
                {isFiltered
                  ? `${filteredCount} / ${items.length} đoạn · ${groupedByShelf.length} bộ truyện`
                  : `${items.length} đoạn tâm đắc đã lưu trên ${groupedByShelf.length} bộ truyện`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {sessionRole === 'owner' && groupedByShelf.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const flatFiltered = groupedByShelf.flatMap(([, list]) => list);
                  void import('@/lib/quoteMarkdownExport').then((m) =>
                    m.downloadQuotesAsMarkdown(flatFiltered),
                  );
                }}
                title="Xuất danh sách trích dẫn đang hiển thị ra tệp Markdown (.md)"
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-line-strong hover:bg-subtle"
              >
                <Download className="h-3.5 w-3.5 text-accent" />
                <span className="hidden sm:inline">Xuất Markdown (.md)</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng Kho trích dẫn"
              className="rounded-xl p-1.5 text-ink-muted transition hover:bg-subtle hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-subtle/40 px-4 py-2.5 sm:px-5">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm trong trích dẫn, ghi chú hoặc tên bộ..."
              className="w-full select-text rounded-xl border border-line bg-surface py-1.5 pl-8 pr-3 text-xs outline-none focus:border-accent"
            />
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setColorFilter('all')}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                colorFilter === 'all'
                  ? 'border-accent/40 bg-accent/12 font-semibold text-accent'
                  : 'border-line bg-surface text-ink-muted hover:text-ink'
              }`}
            >
              Mọi màu
            </button>
            {HIGHLIGHT_COLOR_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setColorFilter((cur) => (cur === opt.id ? 'all' : opt.id))}
                title={opt.label}
                className={`flex h-7 w-7 items-center justify-center rounded-lg border transition ${
                  colorFilter === opt.id
                    ? 'border-accent bg-accent/15 ring-1 ring-accent/30'
                    : 'border-line bg-surface hover:bg-subtle'
                }`}
              >
                <span className={`h-3.5 w-3.5 rounded-full border ${opt.swatchClass}`} />
              </button>
            ))}
          </div>
        </div>

        {deleteError && (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-700 sm:px-5 dark:text-red-300"
          >
            <span>{deleteError}</span>
            <button
              type="button"
              onClick={() => setDeleteError(null)}
              aria-label="Ẩn thông báo lỗi"
              className="rounded p-0.5 transition hover:bg-red-500/15"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="scrollbar-thin min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-xs text-ink-muted">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Đang mở Kho trích dẫn...</span>
            </div>
          ) : groupedByShelf.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-center text-xs text-ink-muted">
              <Highlighter className="h-6 w-6 opacity-50" />
              <p>
                {items.length === 0
                  ? 'Kho trích dẫn đang trống. Hãy bôi màu câu tâm đắc trong lúc đọc sách!'
                  : 'Không tìm thấy trích dẫn nào khớp bộ lọc.'}
              </p>
            </div>
          ) : (
            groupedByShelf.map(([shelfName, shelfItems]) => (
              <section key={shelfName} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-ink">{shelfName}</h3>
                  <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                    {shelfItems.length} trích dẫn
                  </span>
                </div>

                <div className="space-y-2">
                  {shelfItems.map((hl) => {
                    const colorMeta =
                      HIGHLIGHT_COLOR_OPTIONS.find((c) => c.id === hl.color) ||
                      HIGHLIGHT_COLOR_OPTIONS[0];
                    const targetBook = booksById.get(hl.bookId);

                    return (
                      <article
                        key={hl.id}
                        className="rounded-xl border border-line bg-subtle/35 p-3 transition hover:border-line-strong"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full border ${colorMeta.swatchClass}`}
                            />
                            <span className="truncate font-semibold text-ink">{hl.bookTitle}</span>
                            <span>·</span>
                            <span className="truncate">
                              {hl.chapterTitle || `Phần ${hl.chapterIndex + 1}`}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {targetBook && onOpenHighlightBook && (
                              <button
                                type="button"
                                onClick={() => {
                                  onOpenHighlightBook(
                                    targetBook,
                                    hl.chapterIndex,
                                    hl.locator?.scrollRatio ?? 0,
                                  );
                                  onClose();
                                }}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold text-accent transition hover:bg-accent/10"
                              >
                                <span>Mở đọc</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={deletingIds.has(hl.id)}
                              onClick={() => void handleDelete(hl)}
                              aria-label="Xoá trích dẫn"
                              className="rounded-lg p-1 text-ink-muted transition hover:bg-red-500/10 hover:text-red-500 disabled:opacity-45"
                            >
                              {deletingIds.has(hl.id) ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <blockquote className="text-xs leading-relaxed text-ink sm:text-[13px]">
                          “{hl.quoteText}”
                        </blockquote>

                        {hl.note && (
                          <p className="mt-1.5 rounded-lg bg-surface/80 px-2.5 py-1.5 text-xs italic text-ink-muted">
                            ✎ {hl.note}
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
    </ModalShell>
  );
}
