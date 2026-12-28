import type { Account, DmPolicy, ListVisibility } from "../../shared/contracts";
import {
  MAX_FREE_UPLOAD_BYTES,
  MAX_POST_CHARS,
  MAX_VERIFIED_POST_CHARS,
  MAX_VERIFIED_UPLOAD_BYTES,
} from "../../shared/rich-text";
import { randomID, randomToken, sha256 } from "../shared/crypto";
import { HttpError } from "../shared/http";
import type { Env, SessionUserRow, UserRow } from "../shared/platform";
import {
  buildAvatarUrl,
  buildHeaderUrl,
  buildProfileBgUrl,
  headerExists,
  profileBgExists,
} from "./avatar";
import { hasVerifiedPerks, isTrialActive, parseCosmetics } from "./extras";

const SESSION_COOKIE = "fk_session";
const ADMIN_RETURN_COOKIE = "fk_admin_return";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const IMPERSONATE_TTL_SECONDS = 60 * 60 * 2;

interface ImpersonationRecord {
  adminId: string;
  adminHandle: string;
  adminName: string;
  targetId: string;
}

function parseCookies(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    cookies.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return cookies;
}

function sessionCookie(
  request: Request,
  token: string,
  maxAge = SESSION_TTL_SECONDS,
  name = SESSION_COOKIE,
): string {
  const isSecure = new URL(request.url).protocol === "https:";
  const secure = isSecure ? "; Secure" : "";
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearSessionCookie(request: Request): string {
  return sessionCookie(request, "", 0, SESSION_COOKIE);
}

export function clearAdminReturnCookie(request: Request): string {
  return sessionCookie(request, "", 0, ADMIN_RETURN_COOKIE);
}

export interface SessionClientMeta {
  userAgent: string | null;
  ipAddress: string | null;
  ipLocation: string | null;
}

export function extractSessionMeta(request: Request): SessionClientMeta {
  const rawUa = (request.headers.get("User-Agent") ?? "").trim();
  let userAgent: string | null = rawUa ? rawUa.slice(0, 280) : null;
  if (!userAgent) {
    const chPlatform = (request.headers.get("Sec-CH-UA-Platform") ?? "")
      .replace(/^"+|"+$/g, "")
      .trim();
    const chUa = (request.headers.get("Sec-CH-UA") ?? "").trim();
    const combined = [chPlatform, chUa].filter(Boolean).join(" ").trim();
    if (combined) userAgent = combined.slice(0, 280);
  }

  const forwarded = (request.headers.get("X-Forwarded-For") ?? "")
    .split(",")[0]
    ?.trim();
  let ipAddress =
    request.headers.get("CF-Connecting-IP")?.trim() ||
    forwarded ||
    request.headers.get("X-Real-IP")?.trim() ||
    request.headers.get("True-Client-IP")?.trim() ||
    null;

  if (!ipAddress) {
    try {
      const host = new URL(request.url).hostname;
      if (host === "127.0.0.1" || host === "localhost" || host === "::1") {
        ipAddress = "127.0.0.1";
      }
    } catch {
      // ignore invalid URL
    }
  }
  if (ipAddress) ipAddress = ipAddress.slice(0, 64);

  let ipLocation: string | null = null;
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf;
  if (cf && typeof cf === "object") {
    const city = typeof cf.city === "string" ? cf.city.trim() : "";
    const region = typeof cf.region === "string" ? cf.region.trim() : "";
    const country = typeof cf.country === "string" ? cf.country.trim() : "";
    const parts: string[] = [];
    if (city) parts.push(city);
    if (region && region.toLowerCase() !== city.toLowerCase()) {
      parts.push(region);
    }
    if (country && country.toLowerCase() !== region.toLowerCase()) {
      parts.push(country);
    }
    if (parts.length) ipLocation = parts.join(", ").slice(0, 96);
  }

  return { userAgent, ipAddress, ipLocation };
}

export async function createSession(
  env: Env,
  userId: string,
  request: Request,
  ttlSeconds = SESSION_TTL_SECONDS,
): Promise<string> {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const now = Date.now();
  const meta = extractSessionMeta(request);
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, user_agent, ip_address, ip_location, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      randomID(),
      userId,
      tokenHash,
      now + ttlSeconds * 1000,
      now,
      meta.userAgent,
      meta.ipAddress,
      meta.ipLocation,
      now,
    )
    .run();
  return sessionCookie(request, token, ttlSeconds, SESSION_COOKIE);
}

export async function touchSessionMeta(
  env: Env,
  sessionId: string,
  request: Request,
): Promise<void> {
  const meta = extractSessionMeta(request);
  const now = Date.now();
  await env.DB.prepare(
    `UPDATE sessions
     SET user_agent = COALESCE(?, user_agent),
         ip_address = COALESCE(?, ip_address),
         ip_location = COALESCE(?, ip_location),
         last_seen_at = ?
     WHERE id = ?`,
  )
    .bind(meta.userAgent, meta.ipAddress, meta.ipLocation, now, sessionId)
    .run();
}

export async function getImpersonationInfo(
  request: Request,
  env: Env,
): Promise<{ adminHandle: string; adminName: string } | null> {
  const token = parseCookies(request.headers.get("Cookie")).get(
    ADMIN_RETURN_COOKIE,
  );
  if (!token) return null;
  const raw = await env.KV.get(`impersonate:${token}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ImpersonationRecord;
    if (!parsed.adminId || !parsed.adminHandle) return null;
    return {
      adminHandle: parsed.adminHandle,
      adminName: parsed.adminName || parsed.adminHandle,
    };
  } catch {
    return null;
  }
}

export async function clearImpersonationState(
  request: Request,
  env: Env,
): Promise<void> {
  const token = parseCookies(request.headers.get("Cookie")).get(
    ADMIN_RETURN_COOKIE,
  );
  if (!token) return;
  await env.KV.delete(`impersonate:${token}`);
}

export async function startImpersonation(
  request: Request,
  env: Env,
  admin: SessionUserRow,
  targetUserId: string,
): Promise<{
  sessionCookie: string;
  returnCookie: string;
  target: { id: string; handle: string; name: string };
}> {
  if (targetUserId === admin.id) {
    throw new HttpError(400, "CANNOT_IMPERSONATE_SELF", "无需模拟自己的账号。");
  }
  const target = await env.DB.prepare(
    "SELECT id, handle, name, deleted_at, suspended_at FROM users WHERE id = ?",
  )
    .bind(targetUserId)
    .first<{
      id: string;
      handle: string;
      name: string;
      deleted_at: string | null;
      suspended_at: string | null;
    }>();
  if (!target || target.deleted_at) {
    throw new HttpError(404, "USER_NOT_FOUND", "目标用户不存在。");
  }
  if (target.suspended_at) {
    throw new HttpError(
      400,
      "USER_SUSPENDED",
      "目标账号当前处于停用状态，无法模拟登录。请先恢复正常状态。",
    );
  }

  const returnToken = randomToken();
  await env.KV.put(
    `impersonate:${returnToken}`,
    JSON.stringify({
      adminId: admin.id,
      adminHandle: admin.handle,
      adminName: admin.name,
      targetId: target.id,
    } satisfies ImpersonationRecord),
    { expirationTtl: IMPERSONATE_TTL_SECONDS },
  );

  const nextSessionCookie = await createSession(
    env,
    target.id,
    request,
    IMPERSONATE_TTL_SECONDS,
  );
  const returnCookie = sessionCookie(
    request,
    returnToken,
    IMPERSONATE_TTL_SECONDS,
    ADMIN_RETURN_COOKIE,
  );
  return {
    sessionCookie: nextSessionCookie,
    returnCookie,
    target: { id: target.id, handle: target.handle, name: target.name },
  };
}

export async function stopImpersonation(
  request: Request,
  env: Env,
): Promise<{
  account: Account;
  sessionCookie: string;
  clearReturnCookie: string;
}> {
  const token = parseCookies(request.headers.get("Cookie")).get(
    ADMIN_RETURN_COOKIE,
  );
  if (!token) {
    throw new HttpError(400, "NOT_IMPERSONATING", "当前未处于模拟登录状态。");
  }
  const raw = await env.KV.get(`impersonate:${token}`);
  await env.KV.delete(`impersonate:${token}`);
  if (!raw) {
    throw new HttpError(
      401,
      "IMPERSONATE_EXPIRED",
      "模拟会话已过期，请重新登录。",
    );
  }
  let record: ImpersonationRecord;
  try {
    record = JSON.parse(raw) as ImpersonationRecord;
  } catch {
    throw new HttpError(401, "IMPERSONATE_EXPIRED", "模拟会话记录无效。");
  }

  const admin = await env.DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(record.adminId)
    .first<UserRow>();
  if (
    !admin ||
    admin.deleted_at ||
    admin.suspended_at ||
    admin.role !== "admin"
  ) {
    throw new HttpError(403, "ADMIN_UNAVAILABLE", "原管理员账号不可用。");
  }

  await deleteSession(request, env);
  const nextSessionCookie = await createSession(env, admin.id, request);
  const account = await accountFromRow(env, admin);
  return {
    account,
    sessionCookie: nextSessionCookie,
    clearReturnCookie: clearAdminReturnCookie(request),
  };
}

export async function deleteSession(request: Request, env: Env): Promise<void> {
  const token = parseCookies(request.headers.get("Cookie")).get(SESSION_COOKIE);
  if (!token) return;
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await sha256(token))
    .run();
}

export async function getOptionalUser(
  request: Request,
  env: Env,
): Promise<SessionUserRow | null> {
  const token = parseCookies(request.headers.get("Cookie")).get(SESSION_COOKIE);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT u.*, s.id AS session_id
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > ?
       AND u.deleted_at IS NULL
       AND u.suspended_at IS NULL`,
  )
    .bind(await sha256(token), Date.now())
    .first<SessionUserRow>();
}

export async function requireUser(
  request: Request,
  env: Env,
): Promise<SessionUserRow> {
  const user = await getOptionalUser(request, env);
  if (!user) throw new HttpError(401, "UNAUTHORIZED", "请先登录。");
  return user;
}

export async function requireAdmin(
  request: Request,
  env: Env,
): Promise<SessionUserRow> {
  const user = await requireUser(request, env);
  if (user.role !== "admin") {
    throw new HttpError(403, "FORBIDDEN", "需要管理员权限。");
  }
  return user;
}

export async function accountFromRow(
  env: Env,
  row: UserRow & { recovery_code_count?: number },
): Promise<Account> {
  const trialActive = !row.verified && isTrialActive(row.trial_ends_at);
  const effectiveVerified = hasVerifiedPerks(row);
  const trialEligible = !row.verified && !row.trial_started_at;
  const [header, profileBg, recoveryCount] = await Promise.all([
    headerExists(env, row.handle),
    effectiveVerified
      ? profileBgExists(env, row.handle)
      : Promise.resolve(false),
    row.recovery_code_count !== undefined
      ? Promise.resolve(Number(row.recovery_code_count))
      : env.DB.prepare(
          "SELECT COUNT(*) AS count FROM recovery_codes WHERE user_id = ? AND used_at IS NULL",
        )
          .bind(row.id)
          .first<{ count: number }>()
          .then((result) => Number(result?.count ?? 0)),
  ]);
  return {
    id: row.id,
    role: row.role === "admin" ? "admin" : "user",
    verified: effectiveVerified,
    trialActive,
    trialEligible,
    trialStartedAt: row.trial_started_at ?? null,
    trialEndsAt: row.trial_ends_at ?? null,
    postCharLimit: effectiveVerified ? MAX_VERIFIED_POST_CHARS : MAX_POST_CHARS,
    maxUploadBytes: effectiveVerified
      ? MAX_VERIFIED_UPLOAD_BYTES
      : MAX_FREE_UPLOAD_BYTES,
    cosmetics: parseCosmetics(row.cosmetics_json, effectiveVerified),
    pinnedPostId: row.pinned_post_id ?? null,
    profile: {
      name: row.name,
      handle: row.handle,
      bio: row.bio,
      email: row.email,
      region: row.region,
      gender: row.gender,
      birthday: row.birthday,
    },
    avatarUrl: buildAvatarUrl({
      handle: row.handle,
      avatarKey: row.avatar_key,
      avatarMediaId: row.avatar_media_id,
      updatedAt: row.updated_at,
    }),
    headerUrl: buildHeaderUrl({
      handle: row.handle,
      updatedAt: row.updated_at,
      exists: Boolean(header),
    }),
    profileBgUrl: buildProfileBgUrl({
      handle: row.handle,
      updatedAt: row.updated_at,
      exists: Boolean(profileBg),
    }),
    twoFactorEnabled: Boolean(row.two_factor_enabled),
    recoveryCodeCount: recoveryCount,
    dmPolicy: (row.dm_policy ?? "everyone") as DmPolicy,
    followListVisibility: (row.follow_list_visibility ??
      "everyone") as ListVisibility,
    likesVisibility: (row.likes_visibility ?? "everyone") as ListVisibility,
    onlineStatusVisibility: (row.online_status_visibility ??
      "everyone") as ListVisibility,
    dmReadReceipts: row.dm_read_receipts !== 0,
    createdAt: row.created_at,
  };
}
