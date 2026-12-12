import { useMemo, useState } from 'react';
import { Check, Loader2, Plus, RefreshCw, Search, Shield, X } from 'lucide-react';
import type { DiscordGuildRole } from '@/types';
import type { AccessRoleMeta } from '@/lib/bookAccessApi';
import { formatDiscordRoleColorHex } from '@/lib/discordRolesApi';
import { normalizeSearchText } from '@/lib/libraryFiltering';

const DISCORD_ROLE_ID_RE = /^\d{5,32}$/;

export interface DiscordRoleSelectorProps {
  guildRoles: readonly DiscordGuildRole[];
  rolesConfigured: boolean;
  rolesError?: string | null;
  loadingRoles?: boolean;
  selectedRoles: ReadonlyMap<string, AccessRoleMeta>;
  disabled?: boolean;
  onToggleRole: (roleId: string, roleName: string | null) => void;
  onClearRoles: () => void;
  onRefreshRoles?: () => void;
  onInvalidRoleId?: () => void;
}

export function DiscordRoleSelector({
  guildRoles,
  rolesConfigured,
  rolesError,
  loadingRoles = false,
  selectedRoles,
  disabled = false,
  onToggleRole,
  onClearRoles,
  onRefreshRoles,
  onInvalidRoleId,
}: DiscordRoleSelectorProps) {
  const [roleQuery, setRoleQuery] = useState('');
  const [manualRoleId, setManualRoleId] = useState('');
  const [manualRoleName, setManualRoleName] = useState('');

  const knownRoleIds = useMemo(() => new Set(guildRoles.map((r) => r.id)), [guildRoles]);
  const manualOnlyRoles = useMemo(
    () => Array.from(selectedRoles.values()).filter((r) => !knownRoleIds.has(r.roleId)),
    [knownRoleIds, selectedRoles],
  );

  const filteredRoles = useMemo(() => {
    const norm = normalizeSearchText(roleQuery);
    const nonManagedFirst = [...guildRoles].sort((a, b) => {
      if (a.managed !== b.managed) return a.managed ? 1 : -1;
      return b.position - a.position || a.name.localeCompare(b.name, 'vi');
    });
    if (!norm) return nonManagedFirst;
    return nonManagedFirst.filter((r) =>
      normalizeSearchText(`${r.name} ${r.id}`).includes(norm),
    );
  }, [guildRoles, roleQuery]);

  const handleAddManualRole = () => {
    const cleanId = manualRoleId.trim();
    if (!DISCORD_ROLE_ID_RE.test(cleanId)) {
      onInvalidRoleId?.();
      return;
    }
    const matched = guildRoles.find((r) => r.id === cleanId);
    const name = matched?.name || manualRoleName.trim() || null;
    if (!selectedRoles.has(cleanId)) {
      onToggleRole(cleanId, name);
    }
    setManualRoleId('');
    setManualRoleName('');
  };

  return (
    <div className="space-y-3 rounded-xl border border-indigo-500/35 bg-indigo-500/[0.04] p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-ink">
          <Shield className="h-3.5 w-3.5 text-indigo-500" />
          <span>Role Discord được phép mở khoá ({selectedRoles.size})</span>
        </div>
        <div className="flex items-center gap-1.5">
          {selectedRoles.size > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={onClearRoles}
              className="rounded-lg border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink disabled:opacity-45"
            >
              Bỏ chọn tất cả
            </button>
          )}
          {onRefreshRoles && (
            <button
              type="button"
              disabled={disabled || loadingRoles}
              onClick={onRefreshRoles}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink disabled:opacity-45"
            >
              <RefreshCw className={`h-3 w-3 ${loadingRoles ? 'animate-spin' : ''}`} />
              <span>Tải lại Role</span>
            </button>
          )}
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-ink-muted">
        Thành viên sở hữu bất kỳ Role nào được chọn bên dưới trên server Discord sẽ tự động mở khoá
        khi nhận chìa khoá hoặc đồng bộ định kỳ (0 cần tick tay từng người).
      </p>

      {rolesError && (
        <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
          {rolesError}
        </p>
      )}

      {loadingRoles ? (
        <div className="flex items-center justify-center gap-2 py-5 text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
          <span>Đang tải danh sách Role từ server Discord...</span>
        </div>
      ) : (
        <>
          {guildRoles.length > 6 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
              <input
                type="text"
                value={roleQuery}
                disabled={disabled}
                onChange={(e) => setRoleQuery(e.target.value)}
                placeholder="Tìm tên Role hoặc Role ID..."
                className="w-full rounded-lg border border-line bg-surface py-1.5 pl-8 pr-7 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-indigo-500"
              />
              {roleQuery && (
                <button
                  type="button"
                  onClick={() => setRoleQuery('')}
                  aria-label="Xoá từ khoá tìm Role"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {manualOnlyRoles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {manualOnlyRoles.map((r) => (
                <button
                  key={`manual-role-${r.roleId}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggleRole(r.roleId, r.roleName)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-200"
                >
                  <Check className="h-3 w-3" />
                  <span>{r.roleName ? `@${r.roleName}` : r.roleId}</span>
                  <span className="font-mono text-[10px] opacity-70">{r.roleId.slice(-4)}</span>
                </button>
              ))}
            </div>
          )}

          {filteredRoles.length > 0 ? (
            <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1 scrollbar-thin">
              {filteredRoles.map((role) => {
                const checked = selectedRoles.has(role.id);
                const hexColor = formatDiscordRoleColorHex(role.color);
                return (
                  <button
                    key={role.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onToggleRole(role.id, role.name)}
                    title={`Role ID: ${role.id}${role.managed ? ' (Role do Bot/Booster quản lý)' : ''}`}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-45 ${
                      checked
                        ? 'border-indigo-500 bg-indigo-500/18 text-indigo-800 shadow-sm dark:text-indigo-200'
                        : 'border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                      style={{ backgroundColor: hexColor ?? '#94a3b8' }}
                    />
                    {checked && <Check className="h-3 w-3 shrink-0" />}
                    <span className="max-w-[11rem] truncate">@{role.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-line bg-surface/70 px-3 py-3 text-center text-[11px] text-ink-muted">
              {rolesConfigured
                ? 'Không có Role nào khớp từ khoá tìm kiếm.'
                : 'Chưa tải được Role tự động từ Bot — bạn vẫn có thể dán Role ID trực tiếp bên dưới.'}
            </p>
          )}
        </>
      )}

      <div className="flex flex-col gap-1.5 border-t border-line/70 pt-2.5 sm:flex-row">
        <input
          type="text"
          inputMode="numeric"
          value={manualRoleId}
          disabled={disabled}
          onChange={(e) => setManualRoleId(e.target.value)}
          placeholder="Hoặc dán Discord Role ID..."
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-indigo-500"
        />
        <input
          type="text"
          value={manualRoleName}
          disabled={disabled}
          onChange={(e) => setManualRoleName(e.target.value)}
          placeholder="Tên gợi nhớ (tuỳ chọn)"
          className="min-w-0 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-indigo-500 sm:w-36"
        />
        <button
          type="button"
          disabled={disabled || !manualRoleId.trim()}
          onClick={handleAddManualRole}
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-subtle disabled:opacity-45"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Thêm Role</span>
        </button>
      </div>
    </div>
  );
}
