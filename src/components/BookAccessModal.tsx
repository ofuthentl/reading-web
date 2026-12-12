import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ListChecks,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  Book,
  BookAccessMode,
  BookAccessSummary,
  DiscordGuildRole,
  ShelfAccessRuleDetail,
} from '@/types';
import {
  BookAccessTabPanel,
  type BookUiAccessMode,
} from '@/components/BookAccessTabPanel';
import {
  BookChapterLockList,
  type ChapterLockDraftState,
} from '@/components/BookChapterLockList';
import { ModalShell } from '@/components/ModalShell';
import type { SelectedMemberMeta } from '@/components/ShelfAccessMemberList';
import type { ToastType } from '@/hooks/useToast';
import { isCloudMode } from '@/lib/api';
import {
  type AccessRoleMeta,
  type AdminBookChapterAccessItem,
  applyMembersToLockedChapterDrafts,
  buildMemberMetaMap,
  buildRoleMetaMap,
  fetchAdminBookAccessDetail,
  lockChapterDraftsFromIndex,
  saveAdminBookAccessConfig,
  setAllLockedChaptersInheritParent,
  toggleChapterDraftInheritParent,
  toggleChapterDraftLock,
  toggleChapterDraftMember,
  toggleChapterDraftRole,
  unlockAllChapterDrafts,
} from '@/lib/bookAccessApi';
import { getBookSortTitle } from '@/lib/bookMetadata';
import {
  type DiscordAccessPreset,
  fetchAdminDiscordPresets,
} from '@/lib/discordPresetsApi';
import { fetchAdminDiscordRoles } from '@/lib/discordRolesApi';
import { type DiscordGuestRecord, fetchAdminDiscordGuests } from '@/lib/guestCrypto';
import { normalizeSearchText } from '@/lib/libraryFiltering';
import { fetchAdminShelfAccessRules } from '@/lib/shelfAccessApi';

export interface BookAccessModalProps {
  book: Book | null;
  allShelfNames: ReadonlyMap<string, string>;
  onClose: () => void;
  onBookAccessSaved: (bookId: string, summary: BookAccessSummary | null) => void;
  onOpenProtection?: () => void;
  onApiError?: (err: unknown, fallbackMessage: string) => void;
  onNotify?: (message: string, type?: ToastType) => void;
}

export function BookAccessModal({
  book,
  allShelfNames,
  onClose,
  onBookAccessSaved,
  onOpenProtection,
  onApiError,
  onNotify,
}: BookAccessModalProps) {
  const [activeTab, setActiveTab] = useState<'book' | 'chapters'>('book');
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [uiMode, setUiMode] = useState<BookUiAccessMode>('inherit');
  const [shelfRestricted, setShelfRestricted] = useState(false);
  const [shelfAllowedCount, setShelfAllowedCount] = useState(0);
  const [shelfAllowedRoleCount, setShelfAllowedRoleCount] = useState(0);
  const [hasGuestPack, setHasGuestPack] = useState(false);
  const [guests, setGuests] = useState<DiscordGuestRecord[]>([]);
  const [presets, setPresets] = useState<DiscordAccessPreset[]>([]);
  const [shelfRules, setShelfRules] = useState<ShelfAccessRuleDetail[]>([]);
  const [guildRoles, setGuildRoles] = useState<DiscordGuildRole[]>([]);
  const [rolesConfigured, setRolesConfigured] = useState(false);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [refreshingRoles, setRefreshingRoles] = useState(false);
  const [selectedBookMembers, setSelectedBookMembers] = useState<Map<string, SelectedMemberMeta>>(
    () => new Map(),
  );
  const [selectedBookRoles, setSelectedBookRoles] = useState<Map<string, AccessRoleMeta>>(
    () => new Map(),
  );
  const [chapters, setChapters] = useState<AdminBookChapterAccessItem[]>([]);
  const [chapterDrafts, setChapterDrafts] = useState<Map<string, ChapterLockDraftState>>(
    () => new Map(),
  );
  const [memberQuery, setMemberQuery] = useState('');
  const [manualId, setManualId] = useState('');
  const [manualLabel, setManualLabel] = useState('');

  const bookId = book?.id ?? null;

  useEffect(() => {
    if (!bookId) return;
    const controller = new AbortController();
    setActiveTab('book');
    setMemberQuery('');
    setManualId('');
    setManualLabel('');

    if (!isCloudMode) {
      setLoadFailed(false);
      setUiMode('inherit');
      setShelfRestricted(false);
      setShelfAllowedCount(0);
      setShelfAllowedRoleCount(0);
      setHasGuestPack(false);
      setGuests([]);
      setPresets([]);
      setShelfRules([]);
      setGuildRoles([]);
      setRolesConfigured(false);
      setRolesError(null);
      setSelectedBookMembers(new Map());
      setSelectedBookRoles(new Map());
      setChapters([]);
      setChapterDrafts(new Map());
      return () => controller.abort();
    }

    setLoadFailed(false);
    setLoading(true);
    void Promise.all([
      fetchAdminBookAccessDetail(bookId, controller.signal),
      fetchAdminDiscordGuests(),
      fetchAdminShelfAccessRules(),
      fetchAdminDiscordPresets(controller.signal).catch(() => [] as DiscordAccessPreset[]),
      fetchAdminDiscordRoles({ signal: controller.signal }).catch(() => ({
        configured: false,
        roles: [] as DiscordGuildRole[],
        fetchedAt: Date.now(),
        error: 'Không thể tải danh sách Role từ Discord.',
      })),
    ])
      .then(([detail, guestList, rules, presetList, rolesRes]) => {
        if (controller.signal.aborted) return;
        setLoadFailed(false);
        const roleMap = buildRoleMetaMap(detail.bookRule.allowedRoles);
        setSelectedBookMembers(buildMemberMetaMap(detail.bookRule.allowedUsers));
        setSelectedBookRoles(roleMap);
        setUiMode(
          detail.bookRule.mode === 'restricted'
            ? roleMap.size > 0
              ? 'role'
              : 'members'
            : detail.bookRule.mode,
        );
        setShelfRestricted(detail.shelfRestricted);
        setShelfAllowedCount(detail.shelfAllowedCount);
        setShelfAllowedRoleCount(detail.shelfAllowedRoleCount);
        setHasGuestPack(detail.hasGuestPack);
        setGuests(guestList);
        setPresets(presetList);
        setShelfRules(rules);
        setGuildRoles(rolesRes.roles);
        setRolesConfigured(rolesRes.configured);
        setRolesError(rolesRes.error ?? null);
        setChapters(detail.chapters);
        const drafts = new Map<string, ChapterLockDraftState>();
        for (const ch of detail.chapters) {
          drafts.set(ch.chapterKey, {
            locked: ch.locked,
            inheritParent: ch.inheritParent !== false,
            allowedMap: buildMemberMetaMap(ch.allowedUsers),
            allowedRoleMap: buildRoleMetaMap(ch.allowedRoles),
          });
        }
        setChapterDrafts(drafts);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadFailed(true);
          onApiError?.(err, 'Không thể tải cấu hình phân quyền tập và chương.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [bookId, onApiError, reloadNonce]);

  const knownGuestIds = useMemo(() => new Set(guests.map((g) => g.discordUserId)), [guests]);
  const preGrantedOnlyUsers = useMemo(
    () =>
      Array.from(selectedBookMembers.values()).filter(
        (item) => !knownGuestIds.has(item.discordUserId),
      ),
    [knownGuestIds, selectedBookMembers],
  );
  const rulesWithUsers = useMemo(
    () => shelfRules.filter((r) => r.allowedUsers.length > 0),
    [shelfRules],
  );
  const filteredGuests = useMemo(() => {
    const norm = normalizeSearchText(memberQuery);
    if (!norm) return guests;
    return guests.filter((g) =>
      normalizeSearchText(`${g.discordUsername} ${g.discordUserId}`).includes(norm),
    );
  }, [guests, memberQuery]);

  const parentLockSummary = useMemo(() => {
    if (uiMode === 'role' || uiMode === 'members') {
      const parts: string[] = [];
      if (uiMode === 'role' && selectedBookRoles.size > 0) parts.push(`${selectedBookRoles.size} role`);
      if (selectedBookMembers.size > 0) parts.push(`${selectedBookMembers.size} người`);
      return parts.length > 0
        ? `Tập này đang khoá (${parts.join(' · ')})`
        : 'Tập này đang khoá (Chỉ Admin)';
    }
    if (shelfRestricted) {
      const parts: string[] = [];
      if (shelfAllowedRoleCount > 0) parts.push(`${shelfAllowedRoleCount} role`);
      if (shelfAllowedCount > 0) parts.push(`${shelfAllowedCount} người`);
      return parts.length > 0
        ? `Bộ truyện đang khoá (${parts.join(' · ')})`
        : 'Bộ truyện đang khoá (Chỉ Admin)';
    }
    return null;
  }, [
    selectedBookMembers.size,
    selectedBookRoles.size,
    shelfAllowedCount,
    shelfAllowedRoleCount,
    shelfRestricted,
    uiMode,
  ]);

  if (!book) return null;

  const lockedChapterCount = chapters.reduce(
    (acc, ch) => acc + (chapterDrafts.get(ch.chapterKey)?.locked ? 1 : 0),
    0,
  );

  const handleRefreshRoles = async () => {
    if (refreshingRoles || !isCloudMode) return;
    setRefreshingRoles(true);
    try {
      const res = await fetchAdminDiscordRoles({ refresh: true });
      setGuildRoles(res.roles);
      setRolesConfigured(res.configured);
      setRolesError(res.error ?? null);
    } catch (err) {
      onApiError?.(err, 'Không thể làm mới danh sách Role từ Discord.');
    } finally {
      setRefreshingRoles(false);
    }
  };

  const handleSave = async () => {
    if (saving || loading || loadFailed) return;
    if (uiMode === 'role' && selectedBookRoles.size === 0) {
      onNotify?.('Hãy chọn ít nhất 1 Role đặc biệt cho tập này hoặc chuyển chế độ khác.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const backendMode: BookAccessMode =
        uiMode === 'role' || uiMode === 'members' ? 'restricted' : uiMode;
      const lockedChaptersPayload = chapters
        .filter((ch) => chapterDrafts.get(ch.chapterKey)?.locked)
        .map((ch) => {
          const draft = chapterDrafts.get(ch.chapterKey);
          return {
            chapterKey: ch.chapterKey,
            inheritParent: draft?.inheritParent !== false,
            allowedUsers: Array.from(draft?.allowedMap.values() ?? []),
            allowedRoles: Array.from(draft?.allowedRoleMap.values() ?? []),
          };
        });

      const res = await saveAdminBookAccessConfig({
        bookId: book.id,
        mode: backendMode,
        allowedUsers: backendMode === 'restricted' ? Array.from(selectedBookMembers.values()) : [],
        allowedRoles: uiMode === 'role' ? Array.from(selectedBookRoles.values()) : [],
        chapters: lockedChaptersPayload,
      });
      onBookAccessSaved(book.id, res.summary);
      onNotify?.(
        `Đã lưu phân quyền cho "${getBookSortTitle(book)}"${
          lockedChaptersPayload.length > 0 ? ` (${lockedChaptersPayload.length} chương khoá)` : ''
        }.`,
        'success',
      );
      onClose();
    } catch (err) {
      onApiError?.(err, 'Không thể lưu phân quyền tập sách và chương.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      closeDisabled={saving}
      ariaLabelledBy="book-access-modal-title"
      zIndexClass="z-50"
      panelClassName="moonlit-card fade-in flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl dark:border-line-strong/70"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-crimson-accent">
            PHÂN QUYỀN TẬP SÁCH &amp; TỪNG CHƯƠNG
          </p>
          <h2
            id="book-access-modal-title"
            className="mt-0.5 truncate font-display text-lg font-semibold text-ink"
          >
            {getBookSortTitle(book)}
          </h2>
          <p className="mt-0.5 truncate text-xs text-ink-muted">
            Kệ: {book.shelf || 'Kho chưa phân loại'} · Hỗ trợ Role đặc biệt &amp; đồng bộ quyền chương
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          aria-label="Đóng phân quyền tập sách"
          className="rounded-lg p-1.5 text-ink-muted transition hover:bg-subtle hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 border-b border-line bg-canvas/60 px-5 py-2.5 text-xs">
        <button
          type="button"
          disabled={loading || loadFailed}
          onClick={() => setActiveTab('book')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 font-semibold transition disabled:opacity-45 ${
            activeTab === 'book'
              ? 'border-accent bg-accent/12 text-accent'
              : 'border-line bg-surface text-ink-muted hover:text-ink'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>Quyền đọc Tập này</span>
        </button>
        <button
          type="button"
          disabled={loading || loadFailed}
          onClick={() => setActiveTab('chapters')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 font-semibold transition disabled:opacity-45 ${
            activeTab === 'chapters'
              ? 'border-crimson-accent/50 bg-crimson-accent/12 text-crimson-accent'
              : 'border-line bg-surface text-ink-muted hover:text-ink'
          }`}
        >
          <ListChecks className="h-3.5 w-3.5" />
          <span>Khoá từng Chương</span>
          {lockedChapterCount > 0 && (
            <span className="rounded-full bg-crimson-accent px-1.5 py-0.5 text-[10px] text-white">
              {lockedChapterCount}
            </span>
          )}
        </button>
      </div>

      <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-canvas py-12 text-xs text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>Đang tải cấu hình tập sách, Role &amp; mục lục chương...</span>
          </div>
        ) : loadFailed ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-10 text-center text-xs text-red-800 dark:text-red-200">
            <AlertTriangle className="h-5 w-5" />
            <p className="max-w-md leading-relaxed">
              Không tải được cấu hình phân quyền hiện tại từ máy chủ. Nút Lưu đã được tạm khoá để
              tránh vô tình ghi đè quyền cũ bằng mặc định.
            </p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-accent-foreground hover:bg-accent-hover"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Thử tải lại</span>
            </button>
          </div>
        ) : activeTab === 'book' ? (
          <BookAccessTabPanel
            uiMode={uiMode}
            shelfRestricted={shelfRestricted}
            saving={saving}
            guests={guests}
            filteredGuests={filteredGuests}
            preGrantedOnlyUsers={preGrantedOnlyUsers}
            rulesWithUsers={rulesWithUsers}
            allShelfNames={allShelfNames}
            presets={presets}
            guildRoles={guildRoles}
            rolesConfigured={rolesConfigured}
            rolesError={rolesError}
            refreshingRoles={refreshingRoles}
            selectedBookMembers={selectedBookMembers}
            selectedBookRoles={selectedBookRoles}
            memberQuery={memberQuery}
            manualId={manualId}
            manualLabel={manualLabel}
            onChangeUiMode={setUiMode}
            onMemberQueryChange={setMemberQuery}
            onManualIdChange={setManualId}
            onManualLabelChange={setManualLabel}
            onPresetsChanged={setPresets}
            onRefreshRoles={() => void handleRefreshRoles()}
            onSetBookMembers={setSelectedBookMembers}
            onSetBookRoles={setSelectedBookRoles}
            onApiError={onApiError}
            onNotify={onNotify}
          />
        ) : (
          <BookChapterLockList
            hasGuestPack={hasGuestPack}
            parentLockSummary={parentLockSummary}
            chapters={chapters}
            draftByKey={chapterDrafts}
            guests={guests}
            guildRoles={guildRoles}
            onToggleChapterLock={(key) => setChapterDrafts((p) => toggleChapterDraftLock(p, key))}
            onToggleChapterInheritParent={(key) =>
              setChapterDrafts((p) => toggleChapterDraftInheritParent(p, key))
            }
            onSetAllLockedInheritParent={(val) => {
              setChapterDrafts((p) => setAllLockedChaptersInheritParent(p, val));
              onNotify?.(
                val
                  ? 'Đã bật tự đồng bộ quyền từ Bộ/Tập cho mọi chương đang khoá.'
                  : 'Đã tắt đồng bộ từ Bộ/Tập cho mọi chương đang khoá (chỉ mở theo danh sách riêng của chương).',
                'info',
              );
            }}
            onLockFromIndex={(idx) =>
              setChapterDrafts((p) => lockChapterDraftsFromIndex(p, chapters, idx))
            }
            onUnlockAllChapters={() => setChapterDrafts(unlockAllChapterDrafts)}
            onToggleChapterMember={(key, uid, lbl) =>
              setChapterDrafts((p) => toggleChapterDraftMember(p, key, uid, lbl))
            }
            onToggleChapterRole={(key, rid, rname) =>
              setChapterDrafts((p) => toggleChapterDraftRole(p, key, rid, rname))
            }
            onApplyAccessToAllLocked={(sourceMap, sourceRoleMap, inheritParent) => {
              setChapterDrafts((p) =>
                applyMembersToLockedChapterDrafts(p, sourceMap, sourceRoleMap, inheritParent),
              );
              onNotify?.(
                `Đã áp dụng cấu hình (${sourceRoleMap.size} role, ${sourceMap.size} người, ${
                  inheritParent ? 'đồng bộ Bộ/Tập' : 'khoá chặt riêng'
                }) cho mọi chương đang khoá.`,
                'info',
              );
            }}
            onOpenProtection={
              onOpenProtection
                ? () => {
                    onClose();
                    onOpenProtection();
                  }
                : undefined
            }
            onInvalidDiscordId={() =>
              onNotify?.('Discord User ID phải là dãy số hợp lệ.', 'warning')
            }
          />
        )}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3.5">
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          className="rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink-muted transition hover:border-line-strong hover:text-ink disabled:opacity-45"
        >
          Huỷ
        </button>
        <button
          type="button"
          disabled={saving || loading || loadFailed}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-foreground transition hover:bg-accent-hover disabled:opacity-45"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>{saving ? 'Đang lưu...' : 'Lưu phân quyền'}</span>
        </button>
      </div>
    </ModalShell>
  );
}
