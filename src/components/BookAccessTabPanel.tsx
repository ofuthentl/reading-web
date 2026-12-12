import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Globe,
  Layers,
  Lock,
  Shield,
  Users,
} from 'lucide-react';
import type { DiscordGuildRole, ShelfAccessRuleDetail } from '@/types';
import { DiscordPresetPickerBar } from '@/components/DiscordPresetPickerBar';
import { DiscordRoleSelector } from '@/components/DiscordRoleSelector';
import {
  type SelectedMemberMeta,
  ShelfAccessMemberList,
} from '@/components/ShelfAccessMemberList';
import type { ToastType } from '@/hooks/useToast';
import { isCloudMode } from '@/lib/api';
import { type AccessRoleMeta, buildMemberMetaMap } from '@/lib/bookAccessApi';
import type { DiscordAccessPreset } from '@/lib/discordPresetsApi';
import type { DiscordGuestRecord } from '@/lib/guestCrypto';

const DISCORD_ID_RE = /^\d{5,32}$/;

export type BookUiAccessMode = 'inherit' | 'public' | 'role' | 'members';

export interface BookAccessTabPanelProps {
  uiMode: BookUiAccessMode;
  shelfRestricted: boolean;
  saving: boolean;
  guests: readonly DiscordGuestRecord[];
  filteredGuests: readonly DiscordGuestRecord[];
  preGrantedOnlyUsers: readonly SelectedMemberMeta[];
  rulesWithUsers: readonly ShelfAccessRuleDetail[];
  allShelfNames: ReadonlyMap<string, string>;
  presets: readonly DiscordAccessPreset[];
  guildRoles: readonly DiscordGuildRole[];
  rolesConfigured: boolean;
  rolesError: string | null;
  refreshingRoles: boolean;
  selectedBookMembers: ReadonlyMap<string, SelectedMemberMeta>;
  selectedBookRoles: ReadonlyMap<string, AccessRoleMeta>;
  memberQuery: string;
  manualId: string;
  manualLabel: string;
  onChangeUiMode: (next: BookUiAccessMode) => void;
  onMemberQueryChange: (q: string) => void;
  onManualIdChange: (v: string) => void;
  onManualLabelChange: (v: string) => void;
  onPresetsChanged: (next: DiscordAccessPreset[]) => void;
  onRefreshRoles: () => void;
  onSetBookMembers: (updater: (prev: Map<string, SelectedMemberMeta>) => Map<string, SelectedMemberMeta>) => void;
  onSetBookRoles: (updater: (prev: Map<string, AccessRoleMeta>) => Map<string, AccessRoleMeta>) => void;
  onApiError?: (err: unknown, fallbackMessage: string) => void;
  onNotify?: (message: string, type?: ToastType) => void;
}

export function BookAccessTabPanel({
  uiMode,
  shelfRestricted,
  saving,
  guests,
  filteredGuests,
  preGrantedOnlyUsers,
  rulesWithUsers,
  allShelfNames,
  presets,
  guildRoles,
  rolesConfigured,
  rolesError,
  refreshingRoles,
  selectedBookMembers,
  selectedBookRoles,
  memberQuery,
  manualId,
  manualLabel,
  onChangeUiMode,
  onMemberQueryChange,
  onManualIdChange,
  onManualLabelChange,
  onPresetsChanged,
  onRefreshRoles,
  onSetBookMembers,
  onSetBookRoles,
  onApiError,
  onNotify,
}: BookAccessTabPanelProps) {
  const [showRoleExceptions, setShowRoleExceptions] = useState(
    () => uiMode === 'role' && selectedBookMembers.size > 0,
  );

  const memberSection = (
    <div className="space-y-3.5">
      {isCloudMode && (
        <DiscordPresetPickerBar
          presets={presets}
          selectedMap={selectedBookMembers}
          disabled={saving}
          onApplyPreset={(preset, applyMode) => {
            onSetBookMembers((prev) => {
              const next =
                applyMode === 'merge' ? new Map(prev) : new Map<string, SelectedMemberMeta>();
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
          }}
          onPresetsChanged={onPresetsChanged}
          onApiError={onApiError}
          onNotify={onNotify}
        />
      )}
      <ShelfAccessMemberList
        guests={[...guests]}
        filteredGuests={[...filteredGuests]}
        preGrantedOnlyUsers={[...preGrantedOnlyUsers]}
        otherRulesWithUsers={[...rulesWithUsers]}
        allShelfNames={allShelfNames}
        selectedMap={selectedBookMembers}
        memberQuery={memberQuery}
        manualId={manualId}
        manualLabel={manualLabel}
        onMemberQueryChange={onMemberQueryChange}
        onManualIdChange={onManualIdChange}
        onManualLabelChange={onManualLabelChange}
        onToggleMember={(id, label) => {
          onSetBookMembers((prev) => {
            const next = new Map(prev);
            if (next.has(id)) next.delete(id);
            else next.set(id, { discordUserId: id, label });
            return next;
          });
        }}
        onSelectAllActiveGuests={() => {
          onSetBookMembers((prev) => {
            const next = new Map(prev);
            for (const g of guests) {
              if (!g.isBanned) {
                next.set(g.discordUserId, {
                  discordUserId: g.discordUserId,
                  label: g.discordUsername,
                });
              }
            }
            return next;
          });
        }}
        onClearAll={() => onSetBookMembers(() => new Map())}
        onCopyFromRule={(rule) => {
          const next = buildMemberMetaMap(rule.allowedUsers);
          onSetBookMembers(() => next);
          onNotify?.(`Đã sao chép ${next.size} thành viên.`, 'info');
        }}
        onAddManualId={() => {
          const cleanId = manualId.trim();
          if (!DISCORD_ID_RE.test(cleanId)) {
            onNotify?.('Discord User ID phải là dãy số hợp lệ.', 'warning');
            return;
          }
          const matched = guests.find((g) => g.discordUserId === cleanId);
          const label = matched?.discordUsername || manualLabel.trim() || null;
          onSetBookMembers((prev) => {
            const next = new Map(prev);
            next.set(cleanId, { discordUserId: cleanId, label });
            return next;
          });
          onManualIdChange('');
          onManualLabelChange('');
        }}
      />
    </div>
  );

  return (
    <>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChangeUiMode('inherit')}
          className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
            uiMode === 'inherit'
              ? 'border-accent bg-accent/10 text-ink shadow-sm'
              : 'border-line bg-canvas text-ink-muted hover:text-ink'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Layers className="h-3.5 w-3.5 text-accent" />
            Theo bộ (Mặc định)
          </span>
          <span className="text-[11px] leading-snug text-ink-muted">
            {shelfRestricted
              ? 'Kệ đang giới hạn — tập này thừa kế Role & người đọc của kệ.'
              : 'Kệ đang mở công khai — mọi thành viên Discord đọc được.'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeUiMode('public')}
          className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
            uiMode === 'public'
              ? 'border-emerald-500/55 bg-emerald-500/10 text-ink shadow-sm'
              : 'border-line bg-canvas text-ink-muted hover:text-ink'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Globe className="h-3.5 w-3.5 text-emerald-500" />
            Mở công khai đọc thử
          </span>
          <span className="text-[11px] leading-snug text-ink-muted">
            Mở tập này dù cả bộ đang khoá (kết hợp khoá từ Ch.2 cho khách đọc thử).
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeUiMode('role')}
          className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
            uiMode === 'role'
              ? 'border-indigo-500/60 bg-indigo-500/12 text-ink shadow-sm'
              : 'border-line bg-canvas text-ink-muted hover:text-ink'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Shield className="h-3.5 w-3.5 text-indigo-500" />
            Khoá · Role đặc biệt
          </span>
          <span className="text-[11px] leading-snug text-ink-muted">
            Tự mở tập này cho thành viên mang Role Discord chỉ định.
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeUiMode('members')}
          className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
            uiMode === 'members'
              ? 'border-crimson-accent/55 bg-crimson-accent/10 text-ink shadow-sm'
              : 'border-line bg-canvas text-ink-muted hover:text-ink'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Lock className="h-3.5 w-3.5 text-crimson-accent" />
            Khoá · Chọn người
          </span>
          <span className="text-[11px] leading-snug text-ink-muted">
            Chỉ thành viên chọn bên dưới đọc được (0 người = Chỉ Admin).
          </span>
        </button>
      </div>

      {uiMode === 'role' && (
        <div className="space-y-3">
          <DiscordRoleSelector
            guildRoles={guildRoles}
            rolesConfigured={rolesConfigured}
            rolesError={rolesError}
            loadingRoles={refreshingRoles}
            selectedRoles={selectedBookRoles}
            disabled={saving}
            onToggleRole={(roleId, roleName) => {
              onSetBookRoles((prev) => {
                const next = new Map(prev);
                if (next.has(roleId)) next.delete(roleId);
                else next.set(roleId, { roleId, roleName });
                return next;
              });
            }}
            onClearRoles={() => onSetBookRoles(() => new Map())}
            onRefreshRoles={onRefreshRoles}
            onInvalidRoleId={() => onNotify?.('Discord Role ID phải là dãy số hợp lệ.', 'warning')}
          />

          <div className="rounded-xl border border-line bg-canvas">
            <button
              type="button"
              onClick={() => setShowRoleExceptions((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-ink hover:bg-subtle/60"
            >
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-ink-muted" />
                <span>Ngoại lệ thêm thành viên cụ thể ({selectedBookMembers.size})</span>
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
      )}

      {uiMode === 'members' && memberSection}
    </>
  );
}
