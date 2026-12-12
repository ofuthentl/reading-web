import { HttpError, ensureDiscordAccessTable } from './auth';
import type { Env } from './booksDb';

const DISCORD_SNOWFLAKE_RE = /^\d{5,32}$/;
const MAX_ROLE_NAME_LEN = 80;
const MAX_ROLES_PER_TARGET = 50;
const MAX_MEMBER_ROLES = 100;
const GUILD_ROLES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 phút
export const MEMBER_ROLES_SYNC_TTL_MS = 10 * 60 * 1000; // 10 phút
const DISCORD_API_TIMEOUT_MS = 2500;

export interface AccessGrantRole {
  roleId: string;
  roleName: string | null;
  createdAt: number;
}

export interface DiscordGuildRoleDto {
  id: string;
  name: string;
  color: number;
  position: number;
  managed: boolean;
}

export interface AdminDiscordRolesResponse {
  configured: boolean;
  roles: DiscordGuildRoleDto[];
  fetchedAt: number;
  error?: string;
}

let cachedGuildRoles: { guildId: string; roles: DiscordGuildRoleDto[]; fetchedAt: number } | null =
  null;

function cleanConfig(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
}

export function normalizeDiscordRoleIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!DISCORD_SNOWFLAKE_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_MEMBER_ROLES) break;
  }
  return out;
}

export function parseDiscordRolesJson(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    return normalizeDiscordRoleIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function serializeDiscordRolesJson(roleIds: readonly string[]): string {
  return JSON.stringify(normalizeDiscordRoleIds(roleIds));
}

export function sanitizeRoleGrantsList(rawList: unknown, now: number): AccessGrantRole[] {
  const arr = Array.isArray(rawList) ? rawList : [];
  if (arr.length > MAX_ROLES_PER_TARGET) {
    throw new HttpError(`Tối đa ${MAX_ROLES_PER_TARGET} role cho mỗi mục phân quyền.`, 400);
  }
  const seen = new Set<string>();
  const deduped: AccessGrantRole[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { roleId?: unknown; roleName?: unknown };
    const roleId = typeof candidate.roleId === 'string' ? candidate.roleId.trim() : '';
    if (!DISCORD_SNOWFLAKE_RE.test(roleId)) {
      throw new HttpError(
        `Discord Role ID "${roleId || '(trống)'}" không hợp lệ (cần dãy số Role ID Discord).`,
        400,
      );
    }
    if (seen.has(roleId)) continue;
    seen.add(roleId);
    const roleName =
      typeof candidate.roleName === 'string' && candidate.roleName.trim()
        ? candidate.roleName.normalize('NFC').trim().slice(0, MAX_ROLE_NAME_LEN)
        : null;
    deduped.push({ roleId, roleName, createdAt: now });
  }
  return deduped;
}

export function hasMatchingRole(
  guestRoles: readonly string[] | ReadonlySet<string> | undefined,
  allowedRoleIds: ReadonlySet<string> | undefined,
): boolean {
  if (!guestRoles || !allowedRoleIds || allowedRoleIds.size === 0) return false;
  for (const roleId of guestRoles) {
    if (allowedRoleIds.has(roleId)) return true;
  }
  return false;
}

export async function fetchGuildRolesForAdmin(
  env: Pick<Env, 'DISCORD_BOT_TOKEN' | 'DISCORD_GUILD_ID'>,
  forceRefresh = false,
): Promise<AdminDiscordRolesResponse> {
  const botToken = cleanConfig(env.DISCORD_BOT_TOKEN);
  const guildId = cleanConfig(env.DISCORD_GUILD_ID);
  const now = Date.now();
  if (!botToken || !DISCORD_SNOWFLAKE_RE.test(guildId)) {
    return {
      configured: false,
      roles: [],
      fetchedAt: now,
      error: 'Chưa cấu hình DISCORD_BOT_TOKEN hoặc DISCORD_GUILD_ID trên Worker.',
    };
  }

  if (
    !forceRefresh &&
    cachedGuildRoles &&
    cachedGuildRoles.guildId === guildId &&
    now - cachedGuildRoles.fetchedAt < GUILD_ROLES_CACHE_TTL_MS
  ) {
    return {
      configured: true,
      roles: cachedGuildRoles.roles,
      fetchedAt: cachedGuildRoles.fetchedAt,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCORD_API_TIMEOUT_MS);
  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/roles`, {
      method: 'GET',
      headers: { Authorization: `Bot ${botToken}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        configured: true,
        roles: cachedGuildRoles?.guildId === guildId ? cachedGuildRoles.roles : [],
        fetchedAt: cachedGuildRoles?.fetchedAt ?? now,
        error: `Không thể lấy danh sách Role từ Discord (HTTP ${res.status}). Bạn vẫn có thể dán Role ID thủ công.`,
      };
    }
    const rawRoles = (await res.json()) as Array<{
      id?: string;
      name?: string;
      color?: number;
      position?: number;
      managed?: boolean;
    }>;
    const roles: DiscordGuildRoleDto[] = (Array.isArray(rawRoles) ? rawRoles : [])
      .filter((r) => typeof r.id === 'string' && DISCORD_SNOWFLAKE_RE.test(r.id) && r.id !== guildId)
      .map((r) => ({
        id: r.id!,
        name: (typeof r.name === 'string' && r.name.trim()) || `Role ${r.id}`,
        color: typeof r.color === 'number' && Number.isFinite(r.color) ? r.color : 0,
        position: typeof r.position === 'number' && Number.isFinite(r.position) ? r.position : 0,
        managed: Boolean(r.managed),
      }))
      .sort((a, b) => b.position - a.position || a.name.localeCompare(b.name, 'vi'));

    cachedGuildRoles = { guildId, roles, fetchedAt: now };
    return { configured: true, roles, fetchedAt: now };
  } catch (err) {
    return {
      configured: true,
      roles: cachedGuildRoles?.guildId === guildId ? cachedGuildRoles.roles : [],
      fetchedAt: cachedGuildRoles?.fetchedAt ?? now,
      error:
        err instanceof Error
          ? `Lỗi kết nối Discord API: ${err.message}`
          : 'Không thể kết nối Discord API để tải Role.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncDiscordMemberRolesIfStale(
  env: Pick<Env, 'DB' | 'DISCORD_BOT_TOKEN' | 'DISCORD_GUILD_ID'>,
  discordUserId: string,
  currentRoles: readonly string[],
  rolesSyncedAt: number,
  options?: { force?: boolean },
): Promise<{ roles: string[]; synced: boolean; syncedAt: number; inGuild?: boolean }> {
  const now = Date.now();
  const force = options?.force === true;
  if (!force && rolesSyncedAt > 0 && now - rolesSyncedAt < MEMBER_ROLES_SYNC_TTL_MS) {
    return { roles: [...currentRoles], synced: false, syncedAt: rolesSyncedAt };
  }

  const botToken = cleanConfig(env.DISCORD_BOT_TOKEN);
  const guildId = cleanConfig(env.DISCORD_GUILD_ID);
  if (!botToken || !DISCORD_SNOWFLAKE_RE.test(guildId) || !DISCORD_SNOWFLAKE_RE.test(discordUserId)) {
    return { roles: [...currentRoles], synced: false, syncedAt: rolesSyncedAt };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCORD_API_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://discord.com/api/v10/guilds/${guildId}/members/${discordUserId}`,
      {
        method: 'GET',
        headers: { Authorization: `Bot ${botToken}` },
        signal: controller.signal,
      },
    );

    if (res.status === 404) {
      // Thành viên đã rời khỏi server Discord -> thu hồi toàn bộ Role của họ
      await ensureDiscordAccessTable(env.DB);
      await env.DB.prepare(
        'UPDATE discord_access SET discord_roles_json = ?, roles_synced_at = ? WHERE discord_user_id = ?',
      )
        .bind('[]', now, discordUserId)
        .run()
        .catch(() => undefined);
      return { roles: [], synced: true, syncedAt: now, inGuild: false };
    }

    if (!res.ok) {
      return { roles: [...currentRoles], synced: false, syncedAt: rolesSyncedAt };
    }

    const member = (await res.json()) as { roles?: unknown };
    const nextRoles = normalizeDiscordRoleIds(member?.roles);
    await ensureDiscordAccessTable(env.DB);
    await env.DB.prepare(
      'UPDATE discord_access SET discord_roles_json = ?, roles_synced_at = ? WHERE discord_user_id = ?',
    )
      .bind(serializeDiscordRolesJson(nextRoles), now, discordUserId)
      .run()
      .catch(() => undefined);
    return { roles: nextRoles, synced: true, syncedAt: now, inGuild: true };
  } catch {
    return { roles: [...currentRoles], synced: false, syncedAt: rolesSyncedAt };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncAdminSingleGuestRoles(
  env: Pick<Env, 'DB' | 'DISCORD_BOT_TOKEN' | 'DISCORD_GUILD_ID'>,
  rawUserId: string,
): Promise<{
  ok: boolean;
  discordUserId: string;
  discordRoles: string[];
  rolesSyncedAt: number;
  inGuild: boolean | null;
  message: string;
}> {
  const userId = rawUserId.trim();
  if (!DISCORD_SNOWFLAKE_RE.test(userId)) {
    throw new HttpError('Discord User ID không hợp lệ.', 400);
  }
  const botToken = cleanConfig(env.DISCORD_BOT_TOKEN);
  const guildId = cleanConfig(env.DISCORD_GUILD_ID);
  if (!botToken || !DISCORD_SNOWFLAKE_RE.test(guildId)) {
    throw new HttpError(
      'Chưa cấu hình DISCORD_BOT_TOKEN hoặc DISCORD_GUILD_ID trên Worker để đồng bộ Role.',
      400,
    );
  }

  await ensureDiscordAccessTable(env.DB);
  const existing = await env.DB.prepare(
    'SELECT discord_roles_json, roles_synced_at FROM discord_access WHERE discord_user_id = ?',
  )
    .bind(userId)
    .first<{ discord_roles_json: string | null; roles_synced_at: number | null }>();
  if (!existing) {
    throw new HttpError('Không tìm thấy thành viên Discord này trong lịch sử truy cập.', 404);
  }

  const prevRoles = parseDiscordRolesJson(existing.discord_roles_json);
  const prevSyncedAt = Number(existing.roles_synced_at ?? 0);
  const res = await syncDiscordMemberRolesIfStale(env, userId, prevRoles, prevSyncedAt, {
    force: true,
  });
  if (!res.synced) {
    throw new HttpError(
      'Không thể đồng bộ Role từ Discord lúc này (Discord API bận hoặc lỗi mạng).',
      502,
    );
  }
  return {
    ok: true,
    discordUserId: userId,
    discordRoles: res.roles,
    rolesSyncedAt: res.syncedAt,
    inGuild: typeof res.inGuild === 'boolean' ? res.inGuild : null,
    message:
      res.inGuild === false
        ? 'Thành viên này không còn trong server Discord — đã xoá toàn bộ quyền theo Role.'
        : `Đã đồng bộ ${res.roles.length} role từ server Discord.`,
  };
}
