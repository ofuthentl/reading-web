import { useState } from 'react';
import { Flame, Loader2, PinOff, X } from 'lucide-react';
import type { PopularOverrideInfo } from '@/types';
import {
  type PopularPinDurationDays,
  formatPopularPinRemaining,
  pinBookToPopularApi,
  unpinBookFromPopularApi,
} from '@/lib/popularOverridesApi';
import type { ToastType } from '@/hooks/useToast';

const DURATION_OPTIONS: ReadonlyArray<{ value: PopularPinDurationDays; label: string }> = [
  { value: 7, label: '7 ngày' },
  { value: 14, label: '14 ngày' },
  { value: 30, label: '30 ngày' },
  { value: null, label: 'Không hết hạn' },
];

const SORT_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function inferInitialDuration(override?: PopularOverrideInfo): PopularPinDurationDays {
  if (!override) return 7;
  if (override.expiresAt === null) return null;
  const remainDays = (override.expiresAt - Date.now()) / 86_400_000;
  if (remainDays > 21) return 30;
  if (remainDays > 10) return 14;
  return 7;
}

export interface BookPopularPinPanelProps {
  bookId: string;
  bookTitle: string;
  currentOverride?: PopularOverrideInfo;
  allBookIds: readonly string[];
  onPopularOverridesChanged: (
    popularOverrides: Record<string, PopularOverrideInfo>,
    weeklyPopular: string[],
  ) => void;
  onApiError?: (err: unknown, fallbackMessage: string) => void;
  onNotify?: (message: string, type?: ToastType) => void;
  onClose: () => void;
}

export function BookPopularPinPanel({
  bookId,
  bookTitle,
  currentOverride,
  allBookIds,
  onPopularOverridesChanged,
  onApiError,
  onNotify,
  onClose,
}: BookPopularPinPanelProps) {
  const [durationDays, setDurationDays] = useState<PopularPinDurationDays>(() =>
    inferInitialDuration(currentOverride),
  );
  const [sortOrder, setSortOrder] = useState<number>(() => currentOverride?.sortOrder ?? 1);
  const [submitting, setSubmitting] = useState<'save' | 'unpin' | null>(null);

  const isPinned = Boolean(currentOverride);
  const slotLabel = String(sortOrder).padStart(2, '0');

  const handleSave = async () => {
    setSubmitting('save');
    try {
      const res = await pinBookToPopularApi(bookId, { durationDays, sortOrder }, allBookIds);
      onPopularOverridesChanged(res.popularOverrides, res.weeklyPopular);
      const durationText = durationDays === null ? 'không hết hạn' : `${durationDays} ngày`;
      onNotify?.(
        `Đã ghim "${bookTitle}" lên vị trí #${slotLabel} mục Thịnh hành (${durationText}).`,
        'success',
      );
      onClose();
    } catch (err) {
      if (onApiError) onApiError(err, 'Không thể ghim tập sách lên mục Thịnh hành.');
      else onNotify?.(err instanceof Error ? err.message : 'Không thể ghim tập sách.', 'error');
    } finally {
      setSubmitting(null);
    }
  };

  const handleUnpin = async () => {
    setSubmitting('unpin');
    try {
      const res = await unpinBookFromPopularApi(bookId, allBookIds);
      onPopularOverridesChanged(res.popularOverrides, res.weeklyPopular);
      onNotify?.(`Đã bỏ ghim "${bookTitle}" khỏi mục Thịnh hành.`, 'info');
      onClose();
    } catch (err) {
      if (onApiError) onApiError(err, 'Không thể bỏ ghim tập sách.');
      else onNotify?.(err instanceof Error ? err.message : 'Không thể bỏ ghim tập sách.', 'error');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3.5 dark:border-amber-400/30 dark:bg-amber-400/[0.07]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <Flame className="h-3.5 w-3.5 shrink-0" />
            <span>Đẩy lên "Thịnh hành tuần này" (Chỉ Admin)</span>
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            {currentOverride
              ? `Đang ghim vị trí #${String(currentOverride.sortOrder).padStart(2, '0')} · ${formatPopularPinRemaining(currentOverride.expiresAt)}`
              : 'Tập ghim luôn đứng đầu danh sách Thịnh hành; các vị trí còn lại vẫn xếp hạng tự nhiên theo lượt đọc.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting !== null}
          aria-label="Đóng cài đặt ghim Thịnh hành"
          className="rounded-lg p-1 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-3 space-y-2.5">
        <div>
          <span className="text-[11px] font-medium text-ink-muted">Thời hạn tự gỡ</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {DURATION_OPTIONS.map((opt) => {
              const active = durationDays === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => setDurationDays(opt.value)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-amber-500/60 bg-amber-500/18 text-amber-900 dark:border-amber-400/60 dark:text-amber-200'
                      : 'border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="text-[11px] font-medium text-ink-muted">
            Thứ tự ưu tiên (cùng vị trí thì tập ghim sau đứng trước)
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {SORT_SLOTS.map((slot) => {
              const active = sortOrder === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => setSortOrder(slot)}
                  className={`min-w-[2.25rem] rounded-lg border px-2 py-1 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? 'border-amber-500/60 bg-amber-500/18 text-amber-900 dark:border-amber-400/60 dark:text-amber-200'
                      : 'border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink'
                  }`}
                >
                  #{String(slot).padStart(2, '0')}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
        {isPinned && (
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => void handleUnpin()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-500/20 disabled:opacity-60 dark:border-rose-400/35 dark:text-rose-300"
          >
            {submitting === 'unpin' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PinOff className="h-3.5 w-3.5" />
            )}
            <span>Bỏ ghim</span>
          </button>
        )}
        <button
          type="button"
          disabled={submitting !== null}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60 dark:bg-amber-500 dark:text-zinc-950 dark:hover:bg-amber-400"
        >
          {submitting === 'save' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Flame className="h-3.5 w-3.5" />
          )}
          <span>{isPinned ? `Cập nhật ghim #${slotLabel}` : `Ghim lên #${slotLabel}`}</span>
        </button>
      </div>
    </div>
  );
}
