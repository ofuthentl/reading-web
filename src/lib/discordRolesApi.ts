import type { DiscordGuildRole } from '@/types';
import { apiFetch, assertApiConfigured, isCloudMode } from '@/lib/authSession';

export interface AdminDiscordRolesResult {
  configured: boolean;
  roles: DiscordGuildRole[];
  fetchedAt: number;
  error?: string;
}

export interface SyncGuestRolesResult {
  ok: boolean;
  discordUserId: string;
  discordRoles: string[];
  rolesSyncedAt: number;
  inGuild: boolean | null;
  message: string;
}

export function formatDiscordRoleColorHex(color: number | undefined): string | null {
  if (typeof color !== 'number' || !Number.isFinite(color) || color <= 0) return null;
  return `#${Math.min(0xffffff, Math.max(0, Math.floor(color)))
    .toString(16)
    .padStart(6, '0')}`;
}

export async function fetchAdminDiscordRoles(options?: {
  refresh?: boolean;
  signal?: AbortSignal;
}): Promise<AdminDiscordRolesResult> {
  assertApiConfigured();
  if (!isCloudMode) {
    return { configured: false, roles: [], fetchedAt: Date.now() };
  }
  const suffix = options?.refresh ? '?refresh=1' : '';
  const res = await apiFetch(`/api/admin/discord-roles${suffix}`, { signal: options?.signal });
  const data = (await res.json().catch(() => ({}))) as Partial<AdminDiscordRolesResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể tải danh sách Role Discord.');
  }
  return {
    configured: Boolean(data.configured),
    roles: Array.isArray(data.roles) ? data.roles : [],
    fetchedAt: Number(data.fetchedAt ?? Date.now()),
    ...(typeof data.error === 'string' && data.error ? { error: data.error } : {}),
  };
}

export async function syncAdminGuestRoles(discordUserId: string): Promise<SyncGuestRolesResult> {
  assertApiConfigured();
  if (!isCloudMode) {
    return {
      ok: false,
      discordUserId,
      discordRoles: [],
      rolesSyncedAt: Date.now(),
      inGuild: null,
      message: 'Chế độ Local Dev chưa kết nối Discord API.',
    };
  }
  const res = await apiFetch(
    `/api/admin/discord-guests/${encodeURIComponent(discordUserId)}/sync-roles`,
    { method: 'POST' },
  );
  const data = (await res.json().catch(() => ({}))) as Partial<SyncGuestRolesResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Không thể đồng bộ Role cho thành viên Discord.');
  }
  return {
    ok: Boolean(data.ok),
    discordUserId: data.discordUserId || discordUserId,
    discordRoles: Array.isArray(data.discordRoles) ? data.discordRoles : [],
    rolesSyncedAt: Number(data.rolesSyncedAt ?? Date.now()),
    inGuild: typeof data.inGuild === 'boolean' ? data.inGuild : null,
    message: data.message || 'Đã đồng bộ Role thành viên từ Discord.',
  };
}
