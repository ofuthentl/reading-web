import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CopyCheck,
  Link2,
  Link2Off,
  Lock,
  LockOpen,
  Plus,
  Shield,
  ShieldAlert,
  Unlock,
  Users,
} from 'lucide-react';
import type { DiscordGuildRole } from '@/types';
import type { SelectedMemberMeta } from '@/components/ShelfAccessMemberList';
import type {
  AccessRoleMeta,
  AdminBookChapterAccessItem,
  ChapterDraftMapEntry,
} from '@/lib/bookAccessApi';
import { formatDiscordRoleColorHex } from '@/lib/discordRolesApi';
import type { DiscordGuestRecord } from '@/lib/guestCrypto';

const DISCORD_ID_RE = /^\d{5,32}$/;

export type ChapterLockDraftState = ChapterDraftMapEntry;

export interface BookChapterLockListProps {
  hasGuestPack: boolean;
  parentLockSummary: string | null;
  chapters: readonly AdminBookChapterAccessItem[];
  draftByKey: ReadonlyMap<string, ChapterLockDraftState>;
  guests: readonly DiscordGuestRecord[];
  guildRoles: readonly DiscordGuildRole[];
  onToggleChapterLock: (chapterKey: string) => void;
  onToggleChapterInheritParent: (chapterKey: string) => void;
  onSetAllLockedInheritParent: (inheritParent: boolean) => void;
  onLockFromIndex: (startIndex: number) => void;
  onUnlockAllChapters: () => void;
  onToggleChapterMember: (
    chapterKey: string,
    discordUserId: string,
    label: string | null,
  ) => void;
  onToggleChapterRole: (chapterKey: string, roleId: string, roleName: string | null) => void;
  onApplyAccessToAllLocked: (
    members: ReadonlyMap<string, SelectedMemberMeta>,
    roles: ReadonlyMap<string, AccessRoleMeta>,
    inheritParent: boolean,
  ) => void;
  onOpenProtection?: () => void;
  onInvalidDiscordId?: () => void;
}

function formatChapterStatusLabel(
  isLocked: boolean,
  inheritParent: boolean,
  allowedUserCount: number,
  allowedRoleCount: number,
  hasParentLock: boolean,
): string {
  if (!isLocked) return 'Mở cho mọi người vào được tập này';
  const extras: string[] = [];
  if (allowedRoleCount > 0) extras.push(`${allowedRoleCount} role`);
  if (allowedUserCount > 0) extras.push(`${allowedUserCount} người`);
  const extraText = extras.join(' · ');

  if (inheritParent) {
    if (hasParentLock) {
      return extraText
        ? `Đồng bộ Bộ/Tập + mở riêng (${extraText})`
        : 'Tự đồng bộ quyền từ Bộ/Tập đang khoá';
    }
    return extraText
      ? `Khoá chương · mở riêng (${extraText})`
      : 'Khoá chương · tự đồng bộ nếu Bộ/Tập khoá (hiện chỉ Admin)';
  }
  return extraText
    ? `Khoá chặt riêng · mở cho ${extraText}`
    : 'Khoá chặt riêng · Chỉ mình Admin (không kế thừa Bộ/Tập)';
}

export function BookChapterLockList({
  hasGuestPack,
  parentLockSummary,
  chapters,
  draftByKey,
  guests,
  guildRoles,
  onToggleChapterLock,
  onToggleChapterInheritParent,
  onSetAllLockedInheritParent,
  onLockFromIndex,
  onUnlockAllChapters,
  onToggleChapterMember,
  onToggleChapterRole,
  onApplyAccessToAllLocked,
  onOpenProtection,
  onInvalidDiscordId,
}: BookChapterLockListProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [manualId, setManualId] = useState('');
  const [manualLabel, setManualLabel] = useState('');

  if (!hasGuestPack) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-amber-500/45 bg-amber-500/[0.07] px-5 py-9 text-center">
        <ShieldAlert className="h-7 w-7 text-amber-500" />
        <div className="space-y-1">
          <p className="font-display text-sm font-semibold text-ink">
            Tập sách này chưa có gói bảo mật chế độ khách
          </p>
          <p className="max-w-md text-xs leading-relaxed text-ink-muted">
            Danh sách mục lục chương được đọc trực tiếp từ gói mã hoá khách trên D1 (0 tốn băng
            thông R2). Hãy đồng bộ gói bảo mật cho tập này trước khi khoá từng chương.
          </p>
        </div>
        {onOpenProtection && (
          <button
            type="button"
            onClick={onOpenProtection}
            className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground transition hover:bg-accent-hover"
          >
            Mở đồng bộ gói bảo mật khách
          </button>
        )}
      </div>
    );
  }

  if (chapters.length === 0) {
    return (
      <p className="rounded-xl border border-line bg-canvas px-4 py-8 text-center text-xs text-ink-muted">
        Không tìm thấy chương nào trong mục lục của tập sách này.
      </p>
    );
  }

  const lockedStates = chapters
    .map((ch) => draftByKey.get(ch.chapterKey))
    .filter((st): st is ChapterLockDraftState => Boolean(st?.locked));
  const lockedCount = lockedStates.length;
  const syncedLockedCount = lockedStates.filter((st) => st.inheritParent).length;
  const allLockedSynced = lockedCount > 0 && syncedLockedCount === lockedCount;

  const knownIds = new Set(guests.map((g) => g.discordUserId));
  const knownRoleIds = new Set(guildRoles.map((r) => r.id));

  const handleAddManualForChapter = (chapterKey: string) => {
    const cleanId = manualId.trim();
    if (!DISCORD_ID_RE.test(cleanId)) {
      onInvalidDiscordId?.();
      return;
    }
    const matched = guests.find((g) => g.discordUserId === cleanId);
    const label = matched?.discordUsername || manualLabel.trim() || null;
    if (!draftByKey.get(chapterKey)?.allowedMap.has(cleanId)) {
      onToggleChapterMember(chapterKey, cleanId, label);
    }
    setManualId('');
    setManualLabel('');
  };

  return (
    <div className="space-y-3">
      {/* Banner đồng bộ quyền từ Bộ / Tập */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/[0.06] px-3.5 py-2.5 text-xs">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex items-center gap-1.5 font-semibold text-ink">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
            <span>Đồng bộ quyền chương với Bộ / Tập</span>
          </p>
          <p className="text-[11px] leading-snug text-ink-muted">
            {parentLockSummary
              ? `${parentLockSummary} — Ai đã có quyền ở Bộ/Tập sẽ tự động mở các chương đang bật đồng bộ (không phải thêm lại lần 2).`
              : 'Mặc định chương khoá tự động mở cho người/Role được cấp quyền ở Bộ/Tập khoá (tắt riêng từng chương nếu muốn khoá chặt hơn cả Bộ).'}
          </p>
        </div>
        {lockedCount > 0 && (
          <button
            type="button"
            onClick={() => onSetAllLockedInheritParent(!allLockedSynced)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
              allLockedSynced
                ? 'border-indigo-500/45 bg-indigo-500/15 text-indigo-700 hover:bg-indigo-500/25 dark:text-indigo-200'
                : 'border-line bg-surface text-ink-muted hover:text-ink'
            }`}
          >
            {allLockedSynced ? <Link2 className="h-3 w-3" /> : <Link2Off className="h-3 w-3" />}
            <span>
              {allLockedSynced
                ? `Đang đồng bộ (${syncedLockedCount}/${lockedCount})`
                : `Bật đồng bộ tất cả (${syncedLockedCount}/${lockedCount})`}
            </span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs">
        <span className="font-medium text-ink">
          Đang khoá:{' '}
          <strong className="text-crimson-accent">
            {lockedCount} / {chapters.length}
          </strong>{' '}
          chương
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {chapters.length > 1 && (
            <button
              type="button"
              onClick={() => onLockFromIndex(Math.min(1, chapters.length - 1))}
              className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink transition hover:border-line-strong hover:bg-subtle"
            >
              Khoá từ Ch.2 trở đi
            </button>
          )}
          {lockedCount > 0 && (
            <button
              type="button"
              onClick={onUnlockAllChapters}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-muted transition hover:border-line-strong hover:text-ink"
            >
              <Unlock className="h-3 w-3" />
              <span>Mở khoá tất cả</span>
            </button>
          )}
        </div>
      </div>

      <div className="max-h-80 divide-y divide-line overflow-y-auto rounded-xl border border-line bg-canvas scrollbar-thin">
        {chapters.map((ch, idx) => {
          const state = draftByKey.get(ch.chapterKey);
          const isLocked = Boolean(state?.locked);
          const inheritParent = state ? state.inheritParent : true;
          const allowedUserCount = state?.allowedMap.size ?? 0;
          const allowedRoleCount = state?.allowedRoleMap.size ?? 0;
          const isExpanded = isLocked && expandedKey === ch.chapterKey;
          const manualOnlyUsers = state
            ? Array.from(state.allowedMap.values()).filter((u) => !knownIds.has(u.discordUserId))
            : [];
          const manualOnlyRoles = state
            ? Array.from(state.allowedRoleMap.values()).filter((r) => !knownRoleIds.has(r.roleId))
            : [];

          return (
            <div key={ch.chapterKey} className={isLocked ? 'bg-crimson-accent/[0.04]' : undefined}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => onToggleChapterLock(ch.chapterKey)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition ${
                      isLocked
                        ? 'border-crimson-accent/50 bg-crimson-accent text-white'
                        : 'border-line bg-surface text-ink-muted'
                    }`}
                  >
                    {isLocked ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <LockOpen className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink">
                      {ch.title || `Chương ${idx + 1}`}
                    </p>
                    <p className="truncate text-[11px] text-ink-muted">
                      {formatChapterStatusLabel(
                        isLocked,
                        inheritParent,
                        allowedUserCount,
                        allowedRoleCount,
                        Boolean(parentLockSummary),
                      )}
                      {ch.partCount > 1 ? ` · Gộp ${ch.partCount} phần` : ''}
                    </p>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!isLocked && idx < chapters.length - 1 && (
                    <button
                      type="button"
                      onClick={() => onLockFromIndex(idx)}
                      title="Khoá từ chương này đến hết tập"
                      className="rounded-lg border border-line bg-surface px-2 py-1 text-[10px] font-medium text-ink-muted transition hover:border-line-strong hover:text-ink"
                    >
                      Khoá từ đây
                    </button>
                  )}

                  {isLocked && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedKey((cur) => (cur === ch.chapterKey ? null : ch.chapterKey))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink transition hover:border-line-strong"
                    >
                      {inheritParent ? (
                        <Link2 className="h-3 w-3 text-indigo-500" />
                      ) : (
                        <Link2Off className="h-3 w-3 text-ink-faint" />
                      )}
                      {allowedRoleCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-300">
                          <Shield className="h-3 w-3" />
                          {allowedRoleCount}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-0.5">
                        <Users className="h-3 w-3 text-crimson-accent" />
                        {allowedUserCount}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {isExpanded && state && (
                <div className="space-y-2.5 border-t border-line/70 bg-surface/80 px-3.5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-ink">
                      <input
                        type="checkbox"
                        checked={inheritParent}
                        onChange={() => onToggleChapterInheritParent(ch.chapterKey)}
                        className="h-3.5 w-3.5 rounded accent-indigo-500"
                      />
                      <span>Tự đồng bộ quyền từ Bộ / Tập đang khoá</span>
                    </label>
                    {lockedCount > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          onApplyAccessToAllLocked(
                            state.allowedMap,
                            state.allowedRoleMap,
                            state.inheritParent,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-[11px] font-semibold text-accent transition hover:bg-accent/20"
                      >
                        <CopyCheck className="h-3 w-3" />
                        <span>Áp dụng cho mọi chương đang khoá</span>
                      </button>
                    )}
                  </div>

                  {(guildRoles.length > 0 || manualOnlyRoles.length > 0) && (
                    <div className="space-y-1.5">
                      <p className="flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                        <Shield className="h-3 w-3 text-indigo-500" />
                        <span>Role đặc biệt được mở riêng chương này:</span>
                      </p>
                      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                        {manualOnlyRoles.map((r) => (
                          <button
                            key={`mr-${r.roleId}`}
                            type="button"
                            onClick={() => onToggleChapterRole(ch.chapterKey, r.roleId, r.roleName)}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-500 bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-200"
                          >
                            <Check className="h-3 w-3" />
                            <span>{r.roleName ? `@${r.roleName}` : r.roleId}</span>
                          </button>
                        ))}
                        {guildRoles.map((role) => {
                          const checked = state.allowedRoleMap.has(role.id);
                          const hexColor = formatDiscordRoleColorHex(role.color);
                          return (
                            <button
                              key={role.id}
                              type="button"
                              onClick={() => onToggleChapterRole(ch.chapterKey, role.id, role.name)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                                checked
                                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                                  : 'border-line bg-canvas text-ink-muted hover:text-ink'
                              }`}
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: hexColor ?? '#94a3b8' }}
                              />
                              {checked && <Check className="h-3 w-3" />}
                              <span>@{role.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {(guests.length > 0 || manualOnlyUsers.length > 0) && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-ink-muted">
                        Thành viên Discord được mở riêng chương này:
                      </p>
                      <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                        {manualOnlyUsers.map((u) => (
                          <button
                            key={`m-${u.discordUserId}`}
                            type="button"
                            onClick={() =>
                              onToggleChapterMember(ch.chapterKey, u.discordUserId, u.label)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-crimson-accent bg-crimson-accent/15 px-2 py-1 text-[11px] font-medium text-crimson-accent"
                          >
                            <Check className="h-3 w-3" />
                            <span>{u.label || u.discordUserId}</span>
                          </button>
                        ))}
                        {guests.map((g) => {
                          const checked = state.allowedMap.has(g.discordUserId);
                          return (
                            <button
                              key={g.discordUserId}
                              type="button"
                              onClick={() =>
                                onToggleChapterMember(
                                  ch.chapterKey,
                                  g.discordUserId,
                                  g.discordUsername,
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                                checked
                                  ? 'border-crimson-accent bg-crimson-accent/15 text-crimson-accent'
                                  : 'border-line bg-canvas text-ink-muted hover:text-ink'
                              }`}
                            >
                              {checked && <Check className="h-3 w-3" />}
                              <span>{g.discordUsername}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5 sm:flex-row">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={manualId}
                      onChange={(e) => setManualId(e.target.value)}
                      placeholder="Dán Discord User ID..."
                      className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs outline-none focus:border-accent"
                    />
                    <input
                      type="text"
                      value={manualLabel}
                      onChange={(e) => setManualLabel(e.target.value)}
                      placeholder="Tên gợi nhớ"
                      className="min-w-0 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs outline-none focus:border-accent sm:w-32"
                    />
                    <button
                      type="button"
                      disabled={!manualId.trim()}
                      onClick={() => handleAddManualForChapter(ch.chapterKey)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-line-strong bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:bg-subtle disabled:opacity-45"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Thêm</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
