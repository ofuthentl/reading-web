import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type {
  DiscordGuildRole,
  ShelfAccessRuleDetail,
  ShelfAccessSummary,
  ShelfGroup,
} from '@/types';
import { DiscordPresetPickerBar } from '@/components/DiscordPresetPickerBar';
import { DiscordRoleSelector } from '@/components/DiscordRoleSelector';
import { ModalShell } from '@/components/ModalShell';
import {
  type SelectedMemberMeta,
  ShelfAccessMemberList,
} from '@/components/ShelfAccessMemberList';
import { isCloudMode } from '@/lib/api';
import { type AccessRoleMeta, buildRoleMetaMap } from '@/lib/bookAccessApi';
import {
  type DiscordAccessPreset,
  fetchAdminDiscordPresets,
} from '@/lib/discordPresetsApi';
import { fetchAdminDiscordRoles } from '@/lib/discordRolesApi';
import { type DiscordGuestRecord, fetchAdminDiscordGuests } from '@/lib/guestCrypto';
import {
  fetchAdminShelfAccessRules,
  saveAdminShelfAccessRule,
} from '@/lib/shelfAccessApi';
import { normalizeSearchText } from '@/hooks/useLibraryViewState';
import type { ToastType } from '@/hooks/useToast';

const DISCORD_ID_RE = /^\d{5,32}$/;

type ShelfUiAccessMode = 'public' | 'role' | 'members';

const SHELF_MODE_CARDS: ReadonlyArray<{
  id: ShelfUiAccessMode;
  title: string;
  desc: string;
  Icon: typeof Globe;
  activeClass: string;
  iconClass: string;
}> = [
  {
    id: 'public',
    title: 'Mọi thành viên',
    desc: 'Ai có chìa khoá Discord đều đọc được.',
    Icon: Globe,
    activeClass: 'border-accent bg-accent/10 text-ink shadow-sm',
    iconClass: 'text-accent',
  },
  {
    id: 'role',
    title: 'Khoá · Role đặc biệt',
    desc: 'Tự mở cho thành viên mang Role Discord chỉ định.',
    Icon: Shield,
    activeClass: 'border-indigo-500/60 bg-indigo-500/12 text-ink shadow-sm',
    iconClass: 'text-indigo-500',
  },
  {
    id: 'members',
    title: 'Khoá · Chọn người',
    desc: 'Chọn từng người (0 người = Chỉ Admin).',
    Icon: Lock,
    activeClass: 'border-crimson-accent/55 bg-crimson-accent/10 text-ink shadow-sm',
    iconClass: 'text-crimson-accent',
  },
];

export interface ShelfAccessModalProps {
  shelf: ShelfGroup | null;
  allShelfNames: ReadonlyMap<string, string>;
  onClose: () => void;
  onAccessSaved: (shelfName: string, summary: ShelfAccessSummary | null) => void;
  onApiError?: (err: unknown, fallbackMessage: string) => void;
  onNotify?: (message: string, type?: ToastType) => void;
}

export function ShelfAccessModal({
  shelf,
  allShelfNames,
  onClose,
  onAccessSaved,
  onApiError,
  onNotify,
}: ShelfAccessModalProps) {
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [uiMode, setUiMode] = useState<ShelfUiAccessMode>('public');
  const [showRoleExceptions, setShowRoleExceptions] = useState(false);
  const [guests, setGuests] = useState<DiscordGuestRecord[]>([]);
  const [presets, setPresets] = useState<DiscordAccessPreset[]>([]);
  const [allRules, setAllRules] = useState<ShelfAccessRuleDetail[]>([]);
  const [guildRoles, setGuildRoles] = useState<DiscordGuildRole[]>([]);
  const [rolesConfigured, setRolesConfigured] = useState(false);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [refreshingRoles, setRefreshingRoles] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Map<string, SelectedMemberMeta>>(() => new Map());
  const [selectedRolesMap, setSelectedRolesMap] = useState<Map<string, AccessRoleMeta>>(
    () => new Map(),
  );
  const [memberQuery, setMemberQuery] = useState('');
  const [manualId, setManualId] = useState('');
  const [manualLabel, setManualLabel] = useState('');
  const shelfKey = shelf?.key ?? null;

  useEffect(() => {
    if (!shelfKey) return;
    let cancelled = false;
    setMemberQuery('');
    setManualId('');
    setManualLabel('');
    setShowRoleExceptions(false);

    if (!isCloudMode) {
      setLoadFailed(false);
      setUiMode('public');
      setGuests([]);
      setPresets([]);
      setAllRules([]);
      setGuildRoles([]);
      setRolesConfigured(false);
      setRolesError(null);
      setSelectedMap(new Map());
      setSelectedRolesMap(new Map());
      return;
    }

    setLoadFailed(false);
    setLoading(true);
    void Promise.all([
      fetchAdminDiscordGuests(),
      fetchAdminShelfAccessRules(),
      fetchAdminDiscordPresets().catch(() => [] as DiscordAccessPreset[]),
      fetchAdminDiscordRoles().catch(() => ({
        configured: false,
        roles: [] as DiscordGuildRole[],
        fetchedAt: Date.now(),
        error: 'Không thể tải danh sách Role từ Discord.',
      })),
    ])
      .then(([guestList, rules, presetList, rolesRes]) => {
        if (cancelled) return;
        setLoadFailed(false);
        setGuests(guestList);
        setAllRules(rules);
        setPresets(presetList);
        setGuildRoles(rolesRes.roles);
        setRolesConfigured(rolesRes.configured);
        setRolesError(rolesRes.error ?? null);

        const currentRule = rules.find((r) => r.shelfKey === shelfKey);
        if (currentRule) {
          const nextUsers = new Map<string, SelectedMemberMeta>();
          for (const u of currentRule.allowedUsers) {
            nextUsers.set(u.discordUserId, {
              discordUserId: u.discordUserId,
              label: u.discordUsername || u.label || null,
            });
          }
          const nextRoles = buildRoleMetaMap(currentRule.allowedRoles);
          setSelectedMap(nextUsers);
          setSelectedRolesMap(nextRoles);
          setUiMode(nextRoles.size > 0 ? 'role' : 'members');
          setShowRoleExceptions(nextRoles.size > 0 && nextUsers.size > 0);
        } else {
          setUiMode('public');
          setSelectedMap(new Map());
          setSelectedRolesMap(new Map());
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadFailed(true);
          onApiError?.(err, 'Không thể tải danh sách thành viên Discord.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [onApiError, reloadNonce, shelfKey]);

  const knownGuestIds = useMemo(() => new Set(guests.map((g) => g.discordUserId)), [guests]);
  const preGrantedOnlyUsers = useMemo(
    () => Array.from(selectedMap.values()).filter((item) => !knownGuestIds.has(item.discordUserId)),
    [knownGuestIds, selectedMap],
  );
  const otherRulesWithUsers = useMemo(
    () => allRules.filter((r) => shelf && r.shelfKey !== shelf.key && r.allowedUsers.length > 0),
    [allRules, shelf],
  );
  const filteredGuests = useMemo(() => {
    const norm = normalizeSearchText(memberQuery);
    if (!norm) return guests;
    return guests.filter((g) =>
      normalizeSearchText(`${g.discordUsername} ${g.discordUserId}`).includes(norm),
    );
  }, [guests, memberQuery]);

  if (!shelf) return null;

  const toggleMember = (discordUserId: string, preferredLabel: string | null) => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(discordUserId)) next.delete(discordUserId);
      else next.set(discordUserId, { discordUserId, label: preferredLabel });
      return next;
    });
  };

  const toggleRole = (roleId: string, roleName: string | null) => {
    setSelectedRolesMap((prev) => {
      const next = new Map(prev);
      if (next.has(roleId)) next.delete(roleId);
      else next.set(roleId, { roleId, roleName });
      return next;
    });
  };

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

  const handleSelectAllActiveGuests = () => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      for (const g of guests) {
        if (!g.isBanned) {
          next.set(g.discordUserId, { discordUserId: g.discordUserId, label: g.discordUsername });
        }
      }
      return next;
    });
  };

  const handleCopyFromRule = (rule: ShelfAccessRuleDetail) => {
    const next = new Map<string, SelectedMemberMeta>();
    for (const u of rule.allowedUsers) {
      next.set(u.discordUserId, {
        discordUserId: u.discordUserId,
        label: u.discordUsername || u.label || null,
      });
    }
    setSelectedMap(next);
    const sourceLabel = allShelfNames.get(rule.shelfKey) || rule.shelfKey;
    onNotify?.(`Đã sao chép ${next.size} thành viên từ bộ "${sourceLabel}".`, 'info');
  };

  const handleApplyPreset = (preset: DiscordAccessPreset, applyMode: 'replace' | 'merge') => {
    setSelectedMap((prev) => {
      const next = applyMode === 'merge' ? new Map(prev) : new Map<string, SelectedMemberMeta>();
      for (const m of preset.members) {
        next.set(m.discordUserId, {
          discordUserId: m.discordUserId,
          label: m.discordUsername || m.label || null,
        });
      }
      return next;
    });
    onNotify?.(
      applyMode === 'merge'
        ? `Đã cộng gộp ${preset.members.length} thành viên từ nhóm "${preset.name}".`
        : `Đã chọn ${preset.members.length} thành viên theo nhóm "${preset.name}".`,
      'info',
    );
  };

  const handleAddManualId = () => {
    const cleanId = manualId.trim();
    if (!DISCORD_ID_RE.test(cleanId)) {
      onNotify?.('Discord User ID phải là dãy số (ví dụ: 885867086893678612).', 'warning');
      return;
    }
    const matchedGuest = guests.find((g) => g.discordUserId === cleanId);
    const label = matchedGuest?.discordUsername || manualLabel.trim() || null;
    setSelectedMap((prev) => {
      const next = new Map(prev);
      next.set(cleanId, { discordUserId: cleanId, label });
      return next;
    });
    setManualId('');
    setManualLabel('');
  };

  const handleSave = async () => {
    if (saving || loading || loadFailed) return;
    if (uiMode === 'role' && selectedRolesMap.size === 0) {
      onNotify?.('Hãy chọn ít nhất 1 Role đặc biệt hoặc chuyển sang chế độ khoá theo thành viên.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const backendMode = uiMode === 'public' ? 'public' : 'restricted';
      const allowedUsers = backendMode === 'restricted' ? Array.from(selectedMap.values()) : [];
      const allowedRoles = uiMode === 'role' ? Array.from(selectedRolesMap.values()) : [];
      const res = await saveAdminShelfAccessRule({
        shelfName: shelf.name,
        mode: backendMode,
        allowedUsers,
        allowedRoles,
      });
      onAccessSaved(shelf.name, res.summary);
      if (backendMode === 'public') {
        onNotify?.(`Đã mở bộ "${shelf.name}" cho mọi thành viên Discord.`, 'success');
      } else if (allowedRoles.length > 0) {
        const extraNote = allowedUsers.length > 0 ? ` + ${allowedUsers.length} ngoại lệ` : '';
        onNotify?.(`Đã khoá bộ "${shelf.name}" · mở cho ${allowedRoles.length} role đặc biệt${extraNote}.`, 'success');
      } else if (allowedUsers.length > 0) {
        onNotify?.(`Đã giới hạn bộ "${shelf.name}" cho ${allowedUsers.length} thành viên chỉ định.`, 'success');
      } else {
        onNotify?.(`Đã khoá bộ "${shelf.name}" (chỉ Admin đọc được, khách thấy bìa gắn ổ khoá).`, 'success');
      }
      onClose();
    } catch (err) {
      onApiError?.(err, 'Không thể lưu phân quyền cho bộ sách.');
    } finally {
      setSaving(false);
    }
  };

  const memberSection = (
    <div className="space-y-3.5">
      {isCloudMode && (
        <DiscordPresetPickerBar
          presets={presets} selectedMap={selectedMap} disabled={saving}
          onApplyPreset={handleApplyPreset} onPresetsChanged={setPresets}
          onApiError={onApiError} onNotify={onNotify}
        />
      )}
      <ShelfAccessMemberList
        guests={guests} filteredGuests={filteredGuests} preGrantedOnlyUsers={preGrantedOnlyUsers}
        otherRulesWithUsers={otherRulesWithUsers} allShelfNames={allShelfNames}
        selectedMap={selectedMap} memberQuery={memberQuery} manualId={manualId} manualLabel={manualLabel}
        onMemberQueryChange={setMemberQuery} onManualIdChange={setManualId} onManualLabelChange={setManualLabel}
        onToggleMember={toggleMember} onSelectAllActiveGuests={handleSelectAllActiveGuests}
        onClearAll={() => setSelectedMap(new Map())} onCopyFromRule={handleCopyFromRule}
        onAddManualId={handleAddManualId}
      />
    </div>
  );

  return (
    <ModalShell
      open
      onClose={onClose}
      closeDisabled={saving}
      ariaLabelledBy="shelf-access-modal-title"
      zIndexClass="z-50"
      panelClassName="moonlit-card fade-in flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl dark:border-line-strong/70"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-crimson-accent">
            PHÂN QUYỀN ĐỌC THEO BỘ
          </p>
          <h2
            id="shelf-access-modal-title"
            title={shelf.name}
            className="mt-0.5 truncate font-display text-lg font-semibold text-ink sm:text-xl"
          >
            {shelf.name}
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            {shelf.books.length} tập · Tự đồng bộ xuống các chương khoá trong bộ (nếu bật kế thừa)
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          aria-label="Đóng cửa sổ phân quyền"
          className="shrink-0 rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink disabled:opacity-45"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SHELF_MODE_CARDS.map(({ id, title, desc, Icon, activeClass, iconClass }) => (
              <button
                key={id}
                type="button"
                disabled={saving || loading || loadFailed}
                onClick={() => setUiMode(id)}
                className={`flex items-start gap-2 rounded-xl border p-3 text-left transition-all disabled:opacity-45 ${
                  uiMode === id
                    ? activeClass
                    : 'border-line bg-canvas text-ink-muted hover:border-line-strong hover:text-ink'
                }`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${uiMode === id ? iconClass : ''}`} />
                <div>
                  <p className="text-xs font-semibold text-ink">{title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">{desc}</p>
                </div>
              </button>
            ))}
          </div>

          {loading ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-canvas py-10 text-xs text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <span>Đang tải danh sách thành viên &amp; Role Discord...</span>
            </div>
          ) : loadFailed ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-8 text-center text-xs text-red-800 dark:text-red-200">
              <AlertTriangle className="h-5 w-5" />
              <p className="max-w-md leading-relaxed">
                Không tải được phân quyền hiện tại của bộ truyện. Nút Lưu đã bị khoá tạm để tránh vô
                tình mở công khai hoặc xoá danh sách cũ.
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
          ) : uiMode === 'role' ? (
            <div className="space-y-3">
              <DiscordRoleSelector
                guildRoles={guildRoles}
                rolesConfigured={rolesConfigured}
                rolesError={rolesError}
                loadingRoles={refreshingRoles}
                selectedRoles={selectedRolesMap}
                disabled={saving}
                onToggleRole={toggleRole}
                onClearRoles={() => setSelectedRolesMap(new Map())}
                onRefreshRoles={() => void handleRefreshRoles()}
                onInvalidRoleId={() =>
                  onNotify?.('Discord Role ID phải là dãy số hợp lệ.', 'warning')
                }
              />

              <div className="rounded-xl border border-line bg-canvas">
                <button
                  type="button"
                  onClick={() => setShowRoleExceptions((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-ink hover:bg-subtle/60"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-ink-muted" />
                    <span>
                      Ngoại lệ thêm thành viên cụ thể ({selectedMap.size})
                    </span>
                  </span>
                  {showRoleExceptions ? (
                    <ChevronUp className="h-3.5 w-3.5 text-ink-muted" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
                  )}
                </button>
                {showRoleExceptions && (
                  <div className="border-t border-line px-3.5 py-3">{memberSection}</div>
                )}
              </div>
            </div>
          ) : uiMode === 'members' ? (
            memberSection
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink-muted transition-colors hover:border-line-strong hover:bg-subtle hover:text-ink disabled:opacity-45"
          >
            Huỷ
          </button>
          <button
            type="button"
            disabled={saving || loading || loadFailed}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-foreground transition-all hover:bg-accent-hover disabled:opacity-45"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{saving ? 'Đang lưu...' : 'Lưu phân quyền'}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
