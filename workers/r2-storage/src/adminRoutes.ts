import { searchAniListLightNovels } from './anilistProxy';
import { type AuthContext, HttpError, createAuthToken, requireOwner } from './auth';
import { exportOwnerBackup, handleImportOwnerBackupRequest } from './backupRoute';
import {
  getAdminBookAccessDetail,
  putAdminBookAccessConfig,
} from './bookChapterAccessAdminDb';
import type { Env } from './booksDb';
import {
  getDiscordGuestAccessMatrix,
  revokeAllDiscordGuestAccess,
} from './discordAccessMatrixDb';
import {
  createDiscordAccessPreset,
  deleteDiscordAccessPreset,
  listDiscordAccessPresets,
  updateDiscordAccessPreset,
} from './discordPresetsDb';
import { announceDiscordReleases } from './discordRelease';
import { fetchGuildRolesForAdmin, syncAdminSingleGuestRoles } from './discordRoles';
import {
  listDiscordGuests,
  runAdminForensicCheck,
  setDiscordGuestBan,
} from './guestPack';
import { deleteAdminPopularOverride, putAdminPopularOverride } from './popularOverridesDb';
import { revokeOwnerSessionsBefore } from './securityStateDb';
import {
  getAdminShelfAccessOverview,
  putAdminShelfAccessConfig,
} from './shelfAccessDb';
import { cleanupOrphanR2Storage, reconcileR2Storage } from './storageReconcileRoute';
import { getAdminGuestUsageDetail, getAdminUsageReport } from './usageDb';
import { getAdminRecentCommunity } from './usageRecentCommunityDb';

export async function tryHandleAdminRoutes(
  request: Request,
  normalizedPath: string,
  url: URL,
  env: Env,
  auth: AuthContext,
  origin: string | null,
  jsonResponse: (
    body: unknown,
    status: number,
    origin: string | null,
    extraHeaders?: Record<string, string>,
  ) => Response,
): Promise<Response | null> {
  if (!normalizedPath.startsWith('/api/admin/')) return null;

  requireOwner(auth);

  if (normalizedPath === '/api/admin/usage' && request.method === 'GET') {
    const report = await getAdminUsageReport(env, url.searchParams.get('days'));
    return jsonResponse(report, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/usage/recent-community' && request.method === 'GET') {
    const report = await getAdminRecentCommunity(env.DB, url.searchParams.get('limit'));
    return jsonResponse(report, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  const adminGuestUsageMatch = normalizedPath.match(/^\/api\/admin\/usage\/guests\/([^/]+)$/);
  if (adminGuestUsageMatch && request.method === 'GET') {
    const detail = await getAdminGuestUsageDetail(env, adminGuestUsageMatch[1]);
    return jsonResponse(detail, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/discord-guests' && request.method === 'GET') {
    const list = await listDiscordGuests(env.DB);
    return jsonResponse(list, 200, origin);
  }

  if (normalizedPath === '/api/admin/discord-roles' && request.method === 'GET') {
    const refresh = url.searchParams.get('refresh') === '1';
    const data = await fetchGuildRolesForAdmin(env, refresh);
    return jsonResponse(data, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  const adminSyncRolesMatch = normalizedPath.match(
    /^\/api\/admin\/discord-guests\/([^/]+)\/sync-roles$/,
  );
  if (adminSyncRolesMatch && request.method === 'POST') {
    const res = await syncAdminSingleGuestRoles(env, adminSyncRolesMatch[1]);
    return jsonResponse(res, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  const adminBanMatch = normalizedPath.match(/^\/api\/admin\/discord-guests\/([^/]+)\/ban$/);
  if (adminBanMatch && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as {
      banned?: unknown;
      reason?: unknown;
    } | null;
    if (typeof body?.banned !== 'boolean') {
      throw new HttpError('Trạng thái khoá không hợp lệ.', 400);
    }
    const res = await setDiscordGuestBan(
      env.DB,
      adminBanMatch[1],
      body.banned,
      typeof body.reason === 'string' ? body.reason : null,
    );
    return jsonResponse(res, 200, origin);
  }

  const adminGuestMatrixMatch = normalizedPath.match(
    /^\/api\/admin\/discord-guests\/([^/]+)\/access-matrix$/,
  );
  if (adminGuestMatrixMatch && request.method === 'GET') {
    const matrix = await getDiscordGuestAccessMatrix(env.DB, adminGuestMatrixMatch[1]);
    return jsonResponse(matrix, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  const adminGuestRevokeAllMatch = normalizedPath.match(
    /^\/api\/admin\/discord-guests\/([^/]+)\/revoke-all$/,
  );
  if (adminGuestRevokeAllMatch && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const result = await revokeAllDiscordGuestAccess(env.DB, adminGuestRevokeAllMatch[1], body);
    return jsonResponse(result, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/discord-presets' && request.method === 'GET') {
    const data = await listDiscordAccessPresets(env.DB);
    return jsonResponse(data, 200, origin);
  }
  if (normalizedPath === '/api/admin/discord-presets' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const created = await createDiscordAccessPreset(env.DB, body);
    return jsonResponse(created, 201, origin);
  }
  const adminPresetItemMatch = normalizedPath.match(/^\/api\/admin\/discord-presets\/([^/]+)$/);
  if (adminPresetItemMatch && request.method === 'PUT') {
    const body = await request.json().catch(() => null);
    const updated = await updateDiscordAccessPreset(env.DB, adminPresetItemMatch[1], body);
    return jsonResponse(updated, 200, origin);
  }
  if (adminPresetItemMatch && request.method === 'DELETE') {
    const deleted = await deleteDiscordAccessPreset(env.DB, adminPresetItemMatch[1]);
    return jsonResponse(deleted, 200, origin);
  }

  if (normalizedPath === '/api/admin/forensic-check' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
    const report = await runAdminForensicCheck(env, body?.text);
    return jsonResponse(report, 200, origin);
  }

  if (normalizedPath === '/api/admin/shelves/access' && request.method === 'GET') {
    const overview = await getAdminShelfAccessOverview(env.DB);
    return jsonResponse(overview, 200, origin);
  }

  if (normalizedPath === '/api/admin/shelves/access' && request.method === 'PUT') {
    const body = await request.json().catch(() => null);
    const updated = await putAdminShelfAccessConfig(env.DB, body);
    return jsonResponse(updated, 200, origin);
  }

  const adminBookAccessMatch = normalizedPath.match(/^\/api\/admin\/books\/([^/]+)\/access$/);
  if (adminBookAccessMatch && request.method === 'GET') {
    const detail = await getAdminBookAccessDetail(env.DB, adminBookAccessMatch[1]);
    return jsonResponse(detail, 200, origin);
  }
  if (adminBookAccessMatch && request.method === 'PUT') {
    const body = await request.json().catch(() => null);
    const updated = await putAdminBookAccessConfig(env.DB, adminBookAccessMatch[1], body);
    return jsonResponse(updated, 200, origin);
  }

  const adminPopularOverrideMatch = normalizedPath.match(
    /^\/api\/admin\/popular-overrides\/([^/]+)$/,
  );
  if (adminPopularOverrideMatch && request.method === 'PUT') {
    const body = await request.json().catch(() => null);
    const updated = await putAdminPopularOverride(env.DB, adminPopularOverrideMatch[1], body);
    return jsonResponse(updated, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }
  if (adminPopularOverrideMatch && request.method === 'DELETE') {
    const deleted = await deleteAdminPopularOverride(env.DB, adminPopularOverrideMatch[1]);
    return jsonResponse(deleted, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/anilist/search' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const result = await searchAniListLightNovels(body);
    return jsonResponse(result, 200, origin);
  }

  if (normalizedPath === '/api/admin/discord/announce-release' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const result = await announceDiscordReleases(env, body);
    return jsonResponse(result, 200, origin);
  }

  if (normalizedPath === '/api/admin/storage/reconcile' && request.method === 'GET') {
    const report = await reconcileR2Storage(env, url);
    return jsonResponse(report, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/storage/reconcile/cleanup' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const result = await cleanupOrphanR2Storage(env, body);
    return jsonResponse(result, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/backup/export' && request.method === 'GET') {
    const payload = await exportOwnerBackup(env);
    return jsonResponse(payload, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/backup/import' && request.method === 'POST') {
    const result = await handleImportOwnerBackupRequest(env, request);
    return jsonResponse(result, 200, origin, {
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  if (normalizedPath === '/api/admin/sessions/revoke-owner' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { reissueCurrent?: unknown } | null;
    const reissueCurrent = body?.reissueCurrent === true;
    const revokedBefore = await revokeOwnerSessionsBefore(env.DB);
    const nextSession = reissueCurrent ? await createAuthToken(env, revokedBefore) : undefined;
    return jsonResponse(
      {
        ok: true,
        revokedBefore,
        ...(nextSession ? { session: nextSession } : {}),
      },
      200,
      origin,
      {
        'Cache-Control': 'no-store, private',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    );
  }

  return null;
}
