import type {
  AdminRedeemCodeItem,
  CreatorAnalytics,
  CreatorAnalyticsDay,
  CreatorAnalyticsTopPost,
  ListVisibility,
  MutedWordItem,
  NameGradientId,
  SessionItem,
  UserCosmetics,
  UserPresence,
  VerifiedStoreConfig,
} from "../../shared/contracts";
import { escapeHtml } from "../../shared/rich-text";
import { clearProfileCache } from "./profile-cache";
import { usernameKey } from "./usernames";
import { parseMedia } from "../posts/queries";
import { randomID } from "../shared/crypto";
import { HttpError } from "../shared/http";
import type { Env, SessionUserRow } from "../shared/platform";

const VALID_FRAMES = new Set([
  "none",
  "fxter-kinetic",
  "cyber-prism",
  "gold-crown",
  "sakura-glow",
  "abyss-pulse",
  "glitch-scan",
]);

const VALID_THEMES = new Set([
  "default",
  "cobalt-grid",
  "midnight-aurora",
  "crimson-velvet",
  "sakura-mist",
  "cyber-matrix",
]);

const VALID_EFFECTS = new Set([
  "none",
  "starfield",
  "aurora-wave",
  "cyber-rain",
  "sakura-petals",
]);

const VALID_NAME_GRADIENTS = new Set<NameGradientId>([
  "none",
  "fxter-blue",
  "aurora-prism",
  "sunset-gold",
  "sakura-rose",
  "cyber-neon",
  "obsidian-silver",
]);

export const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export function isTrialActive(trialEndsAt?: string | null): boolean {
  if (!trialEndsAt) return false;
  const ts = Date.parse(trialEndsAt);
  return Number.isFinite(ts) && ts > Date.now();
}

export function hasVerifiedPerks(user: {
  verified?: number | boolean | null;
  trial_ends_at?: string | null;
}): boolean {
  return Boolean(user.verified) || isTrialActive(user.trial_ends_at);
}

export function parseCosmetics(
  raw: string | null | undefined,
  verified: boolean,
): UserCosmetics | null {
  if (!verified || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<UserCosmetics>;
    const frame =
      typeof parsed.frame === "string" && VALID_FRAMES.has(parsed.frame)
        ? (parsed.frame as UserCosmetics["frame"])
        : "none";
    const profileTheme =
      typeof parsed.profileTheme === "string" &&
      VALID_THEMES.has(parsed.profileTheme)
        ? (parsed.profileTheme as UserCosmetics["profileTheme"])
        : "default";
    const profileEffect =
      typeof parsed.profileEffect === "string" &&
      VALID_EFFECTS.has(parsed.profileEffect)
        ? (parsed.profileEffect as UserCosmetics["profileEffect"])
        : "none";
    const nameGradient =
      typeof parsed.nameGradient === "string" &&
      VALID_NAME_GRADIENTS.has(parsed.nameGradient as NameGradientId)
        ? (parsed.nameGradient as NameGradientId)
        : "none";
    const accentColor =
      typeof parsed.accentColor === "string" &&
      /^#[0-9a-fA-F]{6}$/.test(parsed.accentColor)
        ? parsed.accentColor
        : null;
    const flair =
      typeof parsed.flair === "string"
        ? parsed.flair.replace(/\s+/g, " ").trim().slice(0, 16) || null
        : null;
    const rawOpacity = Number(parsed.bgOpacity);
    const bgOpacity = Number.isFinite(rawOpacity)
      ? Math.round(Math.min(0.85, Math.max(0.15, rawOpacity)) * 100) / 100
      : undefined;
    const rawBlur = Number(parsed.bgBlur);
    const bgBlur = Number.isFinite(rawBlur)
      ? Math.round(Math.min(16, Math.max(0, rawBlur)))
      : undefined;
    if (
      frame === "none" &&
      profileTheme === "default" &&
      profileEffect === "none" &&
      nameGradient === "none" &&
      !accentColor &&
      !flair &&
      bgOpacity === undefined &&
      bgBlur === undefined
    ) {
      return null;
    }
    return {
      frame,
      profileTheme,
      profileEffect,
      ...(nameGradient !== "none" ? { nameGradient } : {}),
      accentColor,
      flair,
      ...(bgOpacity !== undefined ? { bgOpacity } : {}),
      ...(bgBlur !== undefined ? { bgBlur } : {}),
    };
  } catch {
    return null;
  }
}

export async function updateUserCosmetics(
  env: Env,
  user: SessionUserRow,
  input: Partial<UserCosmetics>,
): Promise<UserCosmetics | null> {
  if (!hasVerifiedPerks(user)) {
    throw new HttpError(
      403,
      "VERIFIED_REQUIRED",
      "自定义皮肤、动态头像框、渐变昵称与主页装饰仅限蓝勾认证或试用期内使用。",
    );
  }
  const normalized = parseCosmetics(JSON.stringify(input), true);
  await env.DB.prepare(
    "UPDATE users SET cosmetics_json = ?, updated_at = ? WHERE id = ?",
  )
    .bind(
      normalized ? JSON.stringify(normalized) : null,
      new Date().toISOString(),
      user.id,
    )
    .run();
  await clearProfileCache(env, user.handle);
  return normalized;
}

export async function startFreeTrial(
  env: Env,
  user: SessionUserRow,
): Promise<{ trialStartedAt: string; trialEndsAt: string }> {
  if (user.verified) {
    throw new HttpError(
      400,
      "ALREADY_VERIFIED",
      "你的账号已是永久蓝勾认证用户。",
    );
  }
  if (user.trial_started_at) {
    throw new HttpError(
      409,
      "TRIAL_ALREADY_USED",
      isTrialActive(user.trial_ends_at)
        ? "你当前已在 7 天免费试用期内。"
        : "每个账号仅可免费试用一次，试用期已结束。",
    );
  }
  const nowMs = Date.now();
  const startedAt = new Date(nowMs).toISOString();
  const endsAt = new Date(nowMs + TRIAL_DURATION_MS).toISOString();
  await env.DB.prepare(
    `UPDATE users
     SET trial_started_at = ?, trial_ends_at = ?, updated_at = ?
     WHERE id = ? AND trial_started_at IS NULL`,
  )
    .bind(startedAt, endsAt, startedAt, user.id)
    .run();
  await clearProfileCache(env, user.handle);
  return { trialStartedAt: startedAt, trialEndsAt: endsAt };
}

export async function getCreatorAnalytics(
  env: Env,
  user: SessionUserRow,
): Promise<CreatorAnalytics> {
  if (!hasVerifiedPerks(user)) {
    throw new HttpError(
      403,
      "VERIFIED_REQUIRED",
      "创作者数据仪表板仅限蓝勾认证或免费试用期内查看。",
    );
  }
  const days = 14;
  const sinceIso = new Date(
    Date.now() - (days - 1) * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [totalsRow, followersRow, dailyRows, topRows] = await Promise.all([
    env.DB.prepare(
      `SELECT
         COUNT(*) AS posts,
         COALESCE(SUM(view_count), 0) AS views,
         COALESCE(SUM(like_count), 0) AS likes,
         COALESCE(SUM(reply_count), 0) AS replies,
         COALESCE(SUM(repost_count), 0) AS reposts
       FROM posts
       WHERE author_id = ? AND deleted_at IS NULL`,
    )
      .bind(user.id)
      .first<{
        posts: number;
        views: number;
        likes: number;
        replies: number;
        reposts: number;
      }>(),
    env.DB.prepare(
      "SELECT COUNT(*) AS total FROM follows WHERE followee_id = ?",
    )
      .bind(user.id)
      .first<{ total: number }>(),
    env.DB.prepare(
      `SELECT
         substr(created_at, 1, 10) AS day,
         COUNT(*) AS posts,
         COALESCE(SUM(view_count), 0) AS views,
         COALESCE(SUM(like_count + reply_count + repost_count), 0) AS interactions
       FROM posts
       WHERE author_id = ? AND deleted_at IS NULL AND created_at >= ?
       GROUP BY day
       ORDER BY day ASC`,
    )
      .bind(user.id, sinceIso.slice(0, 10))
      .all<{
        day: string;
        posts: number;
        views: number;
        interactions: number;
      }>(),
    env.DB.prepare(
      `SELECT id, slug, text, created_at, view_count, like_count, reply_count, repost_count
       FROM posts
       WHERE author_id = ? AND deleted_at IS NULL
       ORDER BY (view_count + like_count * 4 + reply_count * 5 + repost_count * 6) DESC, created_at DESC
       LIMIT 5`,
    )
      .bind(user.id)
      .all<{
        id: string;
        slug: string;
        text: string;
        created_at: string;
        view_count: number;
        like_count: number;
        reply_count: number;
        repost_count: number;
      }>(),
  ]);

  const byDay = new Map(
    (dailyRows.results ?? []).map((row) => [
      row.day,
      {
        posts: Number(row.posts ?? 0),
        views: Number(row.views ?? 0),
        interactions: Number(row.interactions ?? 0),
      },
    ]),
  );
  const series: CreatorAnalyticsDay[] = [];
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(todayUtc.getTime() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const bucket = byDay.get(key);
    series.push({
      date: key,
      posts: bucket?.posts ?? 0,
      views: bucket?.views ?? 0,
      interactions: bucket?.interactions ?? 0,
    });
  }

  const views = Number(totalsRow?.views ?? 0);
  const likes = Number(totalsRow?.likes ?? 0);
  const replies = Number(totalsRow?.replies ?? 0);
  const reposts = Number(totalsRow?.reposts ?? 0);
  const interactions = likes + replies + reposts;
  const engagementRate =
    views > 0 ? Math.round((interactions / views) * 1000) / 10 : 0;

  const topPosts: CreatorAnalyticsTopPost[] = (topRows.results ?? []).map(
    (row) => ({
      id: row.id,
      slug: row.slug,
      handle: user.handle,
      text: row.text.slice(0, 140),
      createdAt: row.created_at,
      views: Number(row.view_count ?? 0),
      likes: Number(row.like_count ?? 0),
      replies: Number(row.reply_count ?? 0),
      reposts: Number(row.repost_count ?? 0),
    }),
  );

  return {
    days,
    totals: {
      posts: Number(totalsRow?.posts ?? 0),
      views,
      likes,
      replies,
      reposts,
      followers: Number(followersRow?.total ?? 0),
      engagementRate,
    },
    series,
    topPosts,
  };
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function createRedeemCodeString(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `FXTR-${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}`;
}

export async function getVerifiedStoreConfig(
  env: Env,
): Promise<VerifiedStoreConfig> {
  const rows = await env.DB.prepare(
    "SELECT key, value FROM site_settings WHERE key IN ('verified_sponsor_url', 'verified_sponsor_note')",
  ).all<{ key: string; value: string }>();
  const map = new Map((rows.results ?? []).map((r) => [r.key, r.value]));
  return {
    sponsorUrl: map.get("verified_sponsor_url") ?? "",
    sponsorNote: map.get("verified_sponsor_note") ?? "",
  };
}

export async function setVerifiedStoreConfig(
  env: Env,
  input: { sponsorUrl?: unknown; sponsorNote?: unknown },
): Promise<VerifiedStoreConfig> {
  const rawUrl =
    typeof input.sponsorUrl === "string" ? input.sponsorUrl.trim() : "";
  if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
    throw new HttpError(
      400,
      "INVALID_URL",
      "赞助 / 收款链接必须以 http:// 或 https:// 开头。",
    );
  }
  const sponsorUrl = rawUrl.slice(0, 500);
  const sponsorNote =
    typeof input.sponsorNote === "string"
      ? input.sponsorNote.trim().slice(0, 400)
      : "";
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES ('verified_sponsor_url', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(sponsorUrl, now),
    env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES ('verified_sponsor_note', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(sponsorNote, now),
  ]);
  return { sponsorUrl, sponsorNote };
}

export async function listRedeemCodes(
  env: Env,
): Promise<AdminRedeemCodeItem[]> {
  const rows = await env.DB.prepare(
    `SELECT
       c.code,
       c.duration_days,
       c.note,
       c.created_at,
       c.redeemed_at,
       creator.handle AS created_by_handle,
       redeemer.handle AS redeemed_by_handle
     FROM verified_redeem_codes c
     LEFT JOIN users creator ON creator.id = c.created_by
     LEFT JOIN users redeemer ON redeemer.id = c.redeemed_by
     ORDER BY c.created_at DESC
     LIMIT 100`,
  ).all<{
    code: string;
    duration_days: number;
    note: string;
    created_at: string;
    redeemed_at: string | null;
    created_by_handle: string | null;
    redeemed_by_handle: string | null;
  }>();
  return (rows.results ?? []).map((row) => ({
    code: row.code,
    durationDays: Number(row.duration_days ?? 0),
    note: row.note ?? "",
    createdByHandle: row.created_by_handle ?? null,
    createdAt: row.created_at,
    redeemedByHandle: row.redeemed_by_handle ?? null,
    redeemedAt: row.redeemed_at ?? null,
  }));
}

export async function generateRedeemCodes(
  env: Env,
  adminId: string,
  input: { count?: unknown; durationDays?: unknown; note?: unknown },
): Promise<AdminRedeemCodeItem[]> {
  const count = Math.min(20, Math.max(1, Math.floor(Number(input.count ?? 1))));
  const rawDuration = Math.floor(Number(input.durationDays ?? 0));
  const durationDays = [0, 30, 90, 365].includes(rawDuration) ? rawDuration : 0;
  const note =
    typeof input.note === "string" ? input.note.trim().slice(0, 120) : "";
  const now = new Date().toISOString();
  const created: string[] = [];
  for (let i = 0; i < count; i++) {
    const code = createRedeemCodeString();
    await env.DB.prepare(
      `INSERT INTO verified_redeem_codes (code, duration_days, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(code, durationDays, note, adminId, now)
      .run();
    created.push(code);
  }
  const all = await listRedeemCodes(env);
  const createdSet = new Set(created);
  return all.filter((item) => createdSet.has(item.code));
}

export async function deleteRedeemCode(
  env: Env,
  rawCode: string,
): Promise<{ ok: true }> {
  const code = rawCode.trim().toUpperCase();
  const res = await env.DB.prepare(
    "DELETE FROM verified_redeem_codes WHERE code = ? AND redeemed_by IS NULL",
  )
    .bind(code)
    .run();
  if (!Number(res.meta?.changes ?? 0)) {
    throw new HttpError(404, "CODE_NOT_FOUND", "兑换码不存在或已被兑换。");
  }
  return { ok: true };
}

export async function redeemVerifiedCode(
  env: Env,
  user: SessionUserRow,
  rawCode: unknown,
): Promise<{
  permanent: boolean;
  durationDays: number;
  expiresAt: string | null;
}> {
  const code =
    typeof rawCode === "string"
      ? rawCode.replace(/\s+/g, "").toUpperCase()
      : "";
  if (!code || code.length < 6 || code.length > 40) {
    throw new HttpError(400, "INVALID_CODE", "请输入有效的兑换码。");
  }
  const existing = await env.DB.prepare(
    "SELECT code, duration_days, redeemed_by FROM verified_redeem_codes WHERE code = ? LIMIT 1",
  )
    .bind(code)
    .first<{
      code: string;
      duration_days: number;
      redeemed_by: string | null;
    }>();
  if (!existing) {
    throw new HttpError(404, "CODE_NOT_FOUND", "兑换码不存在，请核对后重试。");
  }
  if (existing.redeemed_by) {
    throw new HttpError(409, "CODE_ALREADY_USED", "该兑换码已被使用。");
  }
  const now = new Date().toISOString();
  const claim = await env.DB.prepare(
    `UPDATE verified_redeem_codes
     SET redeemed_by = ?, redeemed_at = ?
     WHERE code = ? AND redeemed_by IS NULL`,
  )
    .bind(user.id, now, code)
    .run();
  if (!Number(claim.meta?.changes ?? 0)) {
    throw new HttpError(409, "CODE_ALREADY_USED", "该兑换码已被使用。");
  }

  const durationDays = Number(existing.duration_days ?? 0);
  if (durationDays === 0) {
    await env.DB.prepare(
      "UPDATE users SET verified = 1, updated_at = ? WHERE id = ?",
    )
      .bind(now, user.id)
      .run();
    await clearProfileCache(env, user.handle);
    return { permanent: true, durationDays: 0, expiresAt: null };
  }

  const baseMs = Math.max(
    Date.now(),
    user.trial_ends_at ? Date.parse(user.trial_ends_at) || 0 : 0,
  );
  const nextEndsAt = new Date(
    baseMs + durationDays * 24 * 60 * 60 * 1000,
  ).toISOString();
  await env.DB.prepare(
    `UPDATE users
     SET trial_started_at = COALESCE(trial_started_at, ?),
         trial_ends_at = ?,
         updated_at = ?
     WHERE id = ?`,
  )
    .bind(now, nextEndsAt, now, user.id)
    .run();
  await clearProfileCache(env, user.handle);
  return { permanent: false, durationDays, expiresAt: nextEndsAt };
}

export function normalizeListVisibility(value: unknown): ListVisibility {
  if (value === "mutual" || value === "nobody") return value;
  return "everyone";
}

export async function canViewUserList(
  env: Env,
  viewerId: string | null,
  targetUserId: string,
  visibilityRaw: string | null | undefined,
): Promise<boolean> {
  if (viewerId && viewerId === targetUserId) return true;
  const policy = normalizeListVisibility(visibilityRaw);
  if (policy === "everyone") return true;
  if (policy === "nobody" || !viewerId) return false;
  const row = await env.DB.prepare(
    `SELECT
       EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?) AS a,
       EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?) AS b`,
  )
    .bind(viewerId, targetUserId, targetUserId, viewerId)
    .first<{ a: number; b: number }>();
  return Boolean(row?.a && row?.b);
}

const ONLINE_WINDOW_MS = 3 * 60 * 1000;
const PRESENCE_DB_THROTTLE_SECONDS = 60;
const PRESENCE_KV_TTL_SECONDS = 7 * 24 * 3600;

export async function recordUserPresence(
  env: Env,
  userId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const seenKey = `presence:seen:${userId}`;
  const dbKey = `presence:db:${userId}`;
  try {
    if (env.KV) {
      await env.KV.put(seenKey, now, {
        expirationTtl: PRESENCE_KV_TTL_SECONDS,
      });
      const recent = await env.KV.get(dbKey);
      if (recent) return;
      await env.KV.put(dbKey, "1", {
        expirationTtl: PRESENCE_DB_THROTTLE_SECONDS,
      });
    }
    await env.DB.prepare("UPDATE users SET last_active_at = ? WHERE id = ?")
      .bind(now, userId)
      .run();
  } catch {
    // 忽略偶发在线心跳写入失败，不影响主请求
  }
}

export async function getUserPresence(
  env: Env,
  userId: string,
  dbLastActiveAt?: string | null,
): Promise<UserPresence> {
  let latest = dbLastActiveAt ?? null;
  try {
    if (env.KV) {
      const kvSeen = await env.KV.get(`presence:seen:${userId}`);
      if (kvSeen && (!latest || kvSeen > latest)) {
        latest = kvSeen;
      }
    }
  } catch {
    // KV 不可用时回退数据库时间戳
  }
  const ts = latest ? Date.parse(latest) : NaN;
  const online = Number.isFinite(ts) && Date.now() - ts <= ONLINE_WINDOW_MS;
  return { online, lastActiveAt: latest };
}

export async function updateListPrivacy(
  env: Env,
  user: SessionUserRow,
  patch: {
    followListVisibility?: unknown;
    likesVisibility?: unknown;
    onlineStatusVisibility?: unknown;
    dmReadReceipts?: unknown;
  },
): Promise<{
  followListVisibility: ListVisibility;
  likesVisibility: ListVisibility;
  onlineStatusVisibility: ListVisibility;
  dmReadReceipts: boolean;
}> {
  const nextFollow =
    patch.followListVisibility !== undefined
      ? normalizeListVisibility(patch.followListVisibility)
      : normalizeListVisibility(user.follow_list_visibility);
  const nextLikes =
    patch.likesVisibility !== undefined
      ? normalizeListVisibility(patch.likesVisibility)
      : normalizeListVisibility(user.likes_visibility);
  const nextOnline =
    patch.onlineStatusVisibility !== undefined
      ? normalizeListVisibility(patch.onlineStatusVisibility)
      : normalizeListVisibility(user.online_status_visibility);
  const nextReadReceipts =
    patch.dmReadReceipts !== undefined
      ? Boolean(patch.dmReadReceipts)
      : user.dm_read_receipts !== 0;
  await env.DB.prepare(
    `UPDATE users
     SET follow_list_visibility = ?,
         likes_visibility = ?,
         online_status_visibility = ?,
         dm_read_receipts = ?,
         updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      nextFollow,
      nextLikes,
      nextOnline,
      nextReadReceipts ? 1 : 0,
      new Date().toISOString(),
      user.id,
    )
    .run();
  await clearProfileCache(env, user.handle);
  return {
    followListVisibility: nextFollow,
    likesVisibility: nextLikes,
    onlineStatusVisibility: nextOnline,
    dmReadReceipts: nextReadReceipts,
  };
}

export async function setPinnedPost(
  env: Env,
  user: SessionUserRow,
  postId: string | null,
): Promise<{ pinnedPostId: string | null }> {
  const clean = postId?.trim() || null;
  if (clean) {
    const owned = await env.DB.prepare(
      "SELECT id FROM posts WHERE id = ? AND author_id = ? AND deleted_at IS NULL",
    )
      .bind(clean, user.id)
      .first<{ id: string }>();
    if (!owned) {
      throw new HttpError(404, "POST_NOT_FOUND", "只能置顶自己的有效帖子。");
    }
  }
  await env.DB.prepare(
    "UPDATE users SET pinned_post_id = ?, updated_at = ? WHERE id = ?",
  )
    .bind(clean, new Date().toISOString(), user.id)
    .run();
  await clearProfileCache(env, user.handle);
  return { pinnedPostId: clean };
}

function describeUserAgent(ua: string | null): string {
  const raw = (ua ?? "").trim();
  if (!raw) return "历史登录会话";
  const os = /iPhone|iPod/i.test(raw)
    ? "iPhone"
    : /iPad/i.test(raw)
      ? "iPad"
      : /HarmonyOS|OpenHarmony/i.test(raw)
        ? "HarmonyOS"
        : /Android/i.test(raw)
          ? "Android"
          : /CrOS/i.test(raw)
            ? "ChromeOS"
            : /Mac OS X|Macintosh|macOS/i.test(raw)
              ? "macOS"
              : /Windows/i.test(raw)
                ? "Windows"
                : /Linux|X11|Ubuntu/i.test(raw)
                  ? "Linux"
                  : "桌面/移动设备";
  const browser = /MicroMessenger/i.test(raw)
    ? "微信浏览器"
    : /QQBrowser|QQ\//i.test(raw)
      ? "QQ 浏览器"
      : /Edg\/|EdgiOS|EdgA/i.test(raw)
        ? "Edge"
        : /OPR\/|Opera/i.test(raw)
          ? "Opera"
          : /SamsungBrowser/i.test(raw)
            ? "Samsung Internet"
            : /Arc\//i.test(raw)
              ? "Arc"
              : /Firefox\/|FxiOS/i.test(raw)
                ? "Firefox"
                : /Chrome\/|CriOS|Chromium/i.test(raw)
                  ? "Chrome"
                  : /Safari\//i.test(raw)
                    ? "Safari"
                    : /curl\/|undici|node/i.test(raw)
                      ? "CLI / API"
                      : /AppleWebKit/i.test(raw)
                        ? "WebKit 浏览器"
                        : "浏览器";
  return `${os} · ${browser}`;
}

export async function listActiveSessions(
  env: Env,
  userId: string,
  currentSessionId: string,
): Promise<SessionItem[]> {
  const now = Date.now();
  const res = await env.DB.prepare(
    `SELECT id, user_agent, ip_address, ip_location, last_seen_at, created_at, expires_at
     FROM sessions
     WHERE user_id = ? AND expires_at > ?
     ORDER BY created_at DESC
     LIMIT 30`,
  )
    .bind(userId, now)
    .all<{
      id: string;
      user_agent: string | null;
      ip_address: string | null;
      ip_location: string | null;
      last_seen_at: number | null;
      created_at: number;
      expires_at: number;
    }>();

  return (res.results ?? []).map((row) => ({
    id: row.id,
    userAgent: row.user_agent ?? "",
    deviceLabel: describeUserAgent(row.user_agent),
    ipAddress: row.ip_address ?? null,
    ipLocation: row.ip_location ?? null,
    lastSeenAt: row.last_seen_at
      ? new Date(row.last_seen_at).toISOString()
      : null,
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    isCurrent: row.id === currentSessionId,
  }));
}

export async function revokeUserSession(
  env: Env,
  userId: string,
  sessionId: string,
  currentSessionId: string,
): Promise<{ ok: true }> {
  if (sessionId === currentSessionId) {
    throw new HttpError(
      400,
      "CANNOT_REVOKE_CURRENT",
      "当前设备请直接使用注销。",
    );
  }
  await env.DB.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?")
    .bind(sessionId, userId)
    .run();
  return { ok: true };
}

export async function revokeOtherSessions(
  env: Env,
  userId: string,
  currentSessionId: string,
): Promise<{ ok: true }> {
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?")
    .bind(userId, currentSessionId)
    .run();
  return { ok: true };
}

export async function listMutedWords(
  env: Env,
  userId: string,
): Promise<MutedWordItem[]> {
  const res = await env.DB.prepare(
    `SELECT id, word, created_at
     FROM muted_words
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 100`,
  )
    .bind(userId)
    .all<{ id: string; word: string; created_at: string }>();
  return (res.results ?? []).map((row) => ({
    id: row.id,
    word: row.word,
    createdAt: row.created_at,
  }));
}

export async function addMutedWord(
  env: Env,
  userId: string,
  wordRaw: unknown,
): Promise<MutedWordItem> {
  const word = String(wordRaw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  if (!word) {
    throw new HttpError(400, "INVALID_WORD", "屏蔽词不能为空。");
  }
  const existing = await env.DB.prepare(
    "SELECT id, word, created_at FROM muted_words WHERE user_id = ? AND lower(word) = lower(?)",
  )
    .bind(userId, word)
    .first<{ id: string; word: string; created_at: string }>();
  if (existing) {
    return {
      id: existing.id,
      word: existing.word,
      createdAt: existing.created_at,
    };
  }
  const id = randomID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO muted_words (id, user_id, word, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(id, userId, word, now)
    .run();
  return { id, word, createdAt: now };
}

export async function deleteMutedWord(
  env: Env,
  userId: string,
  id: string,
): Promise<{ ok: true }> {
  await env.DB.prepare("DELETE FROM muted_words WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .run();
  return { ok: true };
}

export async function exportUserArchive(
  env: Env,
  user: SessionUserRow,
  format: "json" | "markdown",
): Promise<{ filename: string; contentType: string; body: string }> {
  const [postsRes, commentsRes, bookmarksRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, slug, text, content_warning, visibility, media_json, created_at, like_count, reply_count, repost_count, view_count
       FROM posts
       WHERE author_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`,
    ).bind(user.id),
    env.DB.prepare(
      `SELECT c.id, c.post_id, c.text, c.created_at, p.slug AS post_slug
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       WHERE c.author_id = ? AND c.deleted_at IS NULL
       ORDER BY c.created_at DESC`,
    ).bind(user.id),
    env.DB.prepare(
      `SELECT p.slug, p.text, p.created_at, u.handle AS author_handle
       FROM bookmarks b
       JOIN posts p ON p.id = b.post_id AND p.deleted_at IS NULL
       JOIN users u ON u.id = p.author_id
       WHERE b.user_id = ?
       ORDER BY b.created_at DESC`,
    ).bind(user.id),
  ]);

  const posts = (postsRes.results ?? []) as Array<{
    id: string;
    slug: string;
    text: string;
    content_warning: string | null;
    visibility: string;
    media_json: string | null;
    created_at: string;
    like_count: number;
    reply_count: number;
    repost_count: number;
    view_count: number;
  }>;
  const comments = (commentsRes.results ?? []) as Array<{
    id: string;
    post_id: string;
    text: string;
    created_at: string;
    post_slug: string;
  }>;
  const bookmarks = (bookmarksRes.results ?? []) as Array<{
    slug: string;
    text: string;
    created_at: string;
    author_handle: string;
  }>;

  const stamp = new Date().toISOString().slice(0, 10);

  if (format === "markdown") {
    const lines: string[] = [
      `# FXTeR 个人数据备份 — ${user.name} (@${user.handle})`,
      "",
      `- 导出时间：${new Date().toISOString()}`,
      `- 邮箱：${user.email}`,
      `- 地区：${user.region || "未填写"}`,
      `- 简介：${user.bio || "未填写"}`,
      `- 帖子总数：${posts.length} | 回复总数：${comments.length} | 收藏总数：${bookmarks.length}`,
      "",
      "---",
      "",
      "## 我的帖子",
      "",
    ];
    for (const p of posts) {
      lines.push(`### ${p.created_at} · [${p.visibility}]`);
      if (p.content_warning) lines.push(`> 内容预警：${p.content_warning}`);
      lines.push("", p.text || "（无正文）", "");
      lines.push(
        `> 👍 ${p.like_count} · 💬 ${p.reply_count} · 🔁 ${p.repost_count} · 👁 ${p.view_count}`,
        "",
      );
    }
    if (comments.length) {
      lines.push("---", "", "## 我的回复", "");
      for (const c of comments) {
        lines.push(
          `- **${c.created_at}**（帖子 \`${c.post_slug}\`）：${c.text}`,
        );
      }
      lines.push("");
    }
    if (bookmarks.length) {
      lines.push("---", "", "## 我的收藏", "");
      for (const b of bookmarks) {
        lines.push(
          `- **@${b.author_handle}** (${b.created_at}): ${b.text.replace(/\s+/g, " ").slice(0, 140)}`,
        );
      }
      lines.push("");
    }
    return {
      filename: `fxter-backup-${user.handle}-${stamp}.md`,
      contentType: "text/markdown; charset=utf-8",
      body: lines.join("\n"),
    };
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    platform: "FXTeR",
    profile: {
      id: user.id,
      handle: user.handle,
      name: user.name,
      email: user.email,
      bio: user.bio,
      region: user.region,
      gender: user.gender,
      birthday: user.birthday,
      createdAt: user.created_at,
    },
    posts: posts.map((p) => ({
      id: p.id,
      slug: p.slug,
      text: p.text,
      contentWarning: p.content_warning,
      visibility: p.visibility,
      createdAt: p.created_at,
      media: parseMedia(p.media_json) ?? [],
      stats: {
        likes: p.like_count,
        replies: p.reply_count,
        reposts: p.repost_count,
        views: p.view_count,
      },
    })),
    comments,
    bookmarks,
  };
  return {
    filename: `fxter-backup-${user.handle}-${stamp}.json`,
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify(payload, null, 2),
  };
}

export async function buildUserRssXml(
  env: Env,
  handle: string,
  siteOrigin: string,
): Promise<string> {
  const user = await env.DB.prepare(
    `SELECT id, handle, name, bio
     FROM users
     WHERE handle_key = ? AND deleted_at IS NULL`,
  )
    .bind(usernameKey(handle))
    .first<{ id: string; handle: string; name: string; bio: string }>();
  if (!user) throw new HttpError(404, "USER_NOT_FOUND", "用户不存在。");

  const postsRes = await env.DB.prepare(
    `SELECT id, slug, text, content_warning, media_json, created_at
     FROM posts
     WHERE author_id = ? AND deleted_at IS NULL AND visibility = 'public'
       AND (repost_kind IS NULL OR repost_kind != 'repost')
     ORDER BY created_at DESC
     LIMIT 30`,
  )
    .bind(user.id)
    .all<{
      id: string;
      slug: string;
      text: string;
      content_warning: string | null;
      media_json: string | null;
      created_at: string;
    }>();

  const origin = siteOrigin.replace(/\/+$/, "");
  const channelLink = `${origin}/user/${encodeURIComponent(user.handle)}`;
  const itemsXml = (postsRes.results ?? [])
    .map((p) => {
      const link = `${origin}/post/${encodeURIComponent(user.handle)}/${encodeURIComponent(p.slug)}`;
      const titleBase =
        (p.content_warning ? `[CW: ${p.content_warning}] ` : "") +
        (p.text || `${user.name} 发布了媒体动态`);
      const title = titleBase.replace(/\s+/g, " ").slice(0, 80);
      const media = parseMedia(p.media_json) ?? [];
      const firstMedia = media[0];
      const enclosure = firstMedia
        ? `\n      <enclosure url="${escapeHtml(`${origin}${firstMedia.url}`)}" length="${firstMedia.byteSize}" type="${escapeHtml(firstMedia.contentType)}" />`
        : "";
      const pubDate = new Date(p.created_at).toUTCString();
      return `    <item>
      <title>${escapeHtml(title)}</title>
      <link>${escapeHtml(link)}</link>
      <guid isPermaLink="true">${escapeHtml(link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${escapeHtml(p.text || "")}</description>${enclosure}
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeHtml(`${user.name} (@${user.handle}) — FXTeR`)}</title>
    <link>${escapeHtml(channelLink)}</link>
    <atom:link href="${escapeHtml(`${channelLink}/rss.xml`)}" rel="self" type="application/rss+xml" />
    <description>${escapeHtml(user.bio || `${user.name} 在 FXTeR 的公开动态`)}</description>
    <language>zh-CN</language>
${itemsXml}
  </channel>
</rss>`;
}
