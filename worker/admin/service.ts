import type {
  AdminAnnouncementItem,
  AdminCommentItem,
  AdminMediaItem,
  AdminOverview,
  AdminPostItem,
  AdminTrashCommentItem,
  AdminTrashPostItem,
  AdminTrashUserItem,
  AdminUserItem,
  PostVisibility,
} from "../../shared/contracts";
import { buildAvatarUrl } from "../accounts/avatar";
import { clearProfileCache } from "../accounts/profile-cache";
import { usernameKey } from "../accounts/usernames";
import { parseByteRange } from "../media/delivery";
import {
  clearMediaReferences,
  syncMediaReferences,
} from "../posts/media-access";
import { normalizeVisibility, parseMedia } from "../posts/queries";
import { randomID } from "../shared/crypto";
import { HttpError } from "../shared/http";
import type { Env } from "../shared/platform";

interface AdminUserRow {
  id: string;
  handle: string;
  name: string;
  email: string;
  role: string;
  verified: number;
  suspended_at: string | null;
  avatar_media_id: string | null;
  avatar_key: string | null;
  updated_at: string;
  created_at: string;
  post_count: number;
  follower_count: number;
  session_count: number;
}

interface AdminPostRow {
  id: string;
  slug: string;
  text: string;
  media_json: string | null;
  visibility: string | null;
  created_at: string;
  reply_count: number;
  repost_count: number;
  like_count: number;
  view_count: number;
  author_id: string;
  author_handle: string;
  author_name: string;
  author_verified: number;
  author_avatar_media_id: string | null;
  author_avatar_key: string | null;
  author_updated_at: string;
}

interface AdminCommentRow {
  id: string;
  post_id: string;
  post_slug: string;
  post_author_handle: string;
  post_text: string;
  text: string;
  media_json: string | null;
  created_at: string;
  author_id: string;
  author_handle: string;
  author_name: string;
  author_verified: number;
  author_avatar_media_id: string | null;
  author_avatar_key: string | null;
  author_updated_at: string;
}

function mapUser(row: AdminUserRow): AdminUserItem {
  return {
    id: row.id,
    handle: row.handle,
    name: row.name,
    email: row.email,
    role: row.role === "admin" ? "admin" : "user",
    verified: Boolean(row.verified),
    suspendedAt: row.suspended_at ?? null,
    avatarUrl: buildAvatarUrl({
      handle: row.handle,
      avatarKey: row.avatar_key,
      avatarMediaId: row.avatar_media_id,
      updatedAt: row.updated_at,
    }),
    createdAt: row.created_at,
    stats: {
      posts: Number(row.post_count ?? 0),
      followers: Number(row.follower_count ?? 0),
      sessions: Number(row.session_count ?? 0),
    },
  };
}

function mapPost(row: AdminPostRow): AdminPostItem {
  const media = parseMedia(row.media_json);
  const first = media?.[0];
  return {
    id: row.id,
    slug: row.slug,
    text: row.text,
    visibility: normalizeVisibility(row.visibility),
    createdAt: row.created_at,
    mediaCount: media?.length ?? 0,
    coverUrl: first?.url ?? null,
    coverType: first?.contentType ?? null,
    author: {
      id: row.author_id,
      handle: row.author_handle,
      name: row.author_name,
      verified: Boolean(row.author_verified),
      avatarUrl: buildAvatarUrl({
        handle: row.author_handle,
        avatarKey: row.author_avatar_key,
        avatarMediaId: row.author_avatar_media_id,
        updatedAt: row.author_updated_at,
      }),
    },
    stats: {
      replies: Number(row.reply_count ?? 0),
      reposts: Number(row.repost_count ?? 0),
      likes: Number(row.like_count ?? 0),
      views: Number(row.view_count ?? 0),
    },
  };
}

function mapComment(row: AdminCommentRow): AdminCommentItem {
  const media = parseMedia(row.media_json);
  return {
    id: row.id,
    postId: row.post_id,
    postSlug: row.post_slug,
    postAuthorHandle: row.post_author_handle,
    postExcerpt: row.post_text.slice(0, 80),
    text: row.text,
    mediaCount: media?.length ?? 0,
    createdAt: row.created_at,
    author: {
      id: row.author_id,
      handle: row.author_handle,
      name: row.author_name,
      verified: Boolean(row.author_verified),
      avatarUrl: buildAvatarUrl({
        handle: row.author_handle,
        avatarKey: row.author_avatar_key,
        avatarMediaId: row.author_avatar_media_id,
        updatedAt: row.author_updated_at,
      }),
    },
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function clampInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export async function getAdminOverview(env: Env): Promise<AdminOverview> {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const nowMs = Date.now();
  const [countsRes, recentPostsRes, recentUsersRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS users,
         (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL) AS posts,
         (SELECT COUNT(*) FROM comments WHERE deleted_at IS NULL) AS comments,
         (SELECT COUNT(*) FROM media_objects WHERE status = 'ready') AS media,
         (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND verified = 1) AS verified_users,
         (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND suspended_at IS NOT NULL) AS suspended_users,
         (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL AND created_at >= ?) AS posts_24h,
         (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND created_at >= ?) AS users_24h`,
    ).bind(since24h, since24h),
    env.DB.prepare(
      `SELECT
         p.id, p.slug, p.text, p.media_json, p.visibility, p.created_at,
         p.reply_count, p.repost_count, p.like_count, p.view_count,
         u.id AS author_id, u.handle AS author_handle, u.name AS author_name,
         u.verified AS author_verified, u.avatar_media_id AS author_avatar_media_id,
         u.avatar_key AS author_avatar_key, u.updated_at AS author_updated_at
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.deleted_at IS NULL
       ORDER BY p.created_at DESC
       LIMIT 5`,
    ),
    env.DB.prepare(
      `SELECT
         u.id, u.handle, u.name, u.email, u.role, u.verified, u.suspended_at,
         u.avatar_media_id, u.avatar_key, u.updated_at, u.created_at,
         (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id AND p.deleted_at IS NULL) AS post_count,
         (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS follower_count,
         (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS session_count
       FROM users u
       WHERE u.deleted_at IS NULL
       ORDER BY u.created_at DESC
       LIMIT 5`,
    ).bind(nowMs),
  ]);

  const countsRow = (
    countsRes.results as
      | Array<{
          users: number;
          posts: number;
          comments: number;
          media: number;
          verified_users: number;
          suspended_users: number;
          posts_24h: number;
          users_24h: number;
        }>
      | undefined
  )?.[0];

  return {
    counts: {
      users: Number(countsRow?.users ?? 0),
      posts: Number(countsRow?.posts ?? 0),
      comments: Number(countsRow?.comments ?? 0),
      media: Number(countsRow?.media ?? 0),
      verifiedUsers: Number(countsRow?.verified_users ?? 0),
      suspendedUsers: Number(countsRow?.suspended_users ?? 0),
      postsLast24h: Number(countsRow?.posts_24h ?? 0),
      usersLast24h: Number(countsRow?.users_24h ?? 0),
    },
    recentPosts: ((recentPostsRes.results ?? []) as AdminPostRow[]).map(
      mapPost,
    ),
    recentUsers: ((recentUsersRes.results ?? []) as AdminUserRow[]).map(
      mapUser,
    ),
  };
}

export async function listAdminPosts(
  env: Env,
  url: URL,
): Promise<{ posts: AdminPostItem[]; total: number }> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  const handle = url.searchParams.get("handle")?.trim().replace(/^@/, "") ?? "";
  const visibility = url.searchParams.get("visibility")?.trim() ?? "";
  const limit = clampInt(url.searchParams.get("limit"), 50, 1, 100);
  const offset = clampInt(url.searchParams.get("offset"), 0, 0, 1_000_000);

  const conditions = ["p.deleted_at IS NULL"];
  const params: unknown[] = [];

  if (q) {
    const like = `%${escapeLike(q)}%`;
    conditions.push(
      "(p.text LIKE ? ESCAPE '\\' OR u.handle LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR p.id LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like, like);
  }
  if (handle) {
    conditions.push("u.handle_key = ?");
    params.push(usernameKey(handle));
  }
  if (
    visibility === "public" ||
    visibility === "mutual" ||
    visibility === "private"
  ) {
    conditions.push("p.visibility = ?");
    params.push(visibility);
  }

  const where = conditions.join(" AND ");
  const [countRes, rowsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE ${where}`,
    ).bind(...params),
    env.DB.prepare(
      `SELECT
         p.id, p.slug, p.text, p.media_json, p.visibility, p.created_at,
         p.reply_count, p.repost_count, p.like_count, p.view_count,
         u.id AS author_id, u.handle AS author_handle, u.name AS author_name,
         u.verified AS author_verified, u.avatar_media_id AS author_avatar_media_id,
         u.avatar_key AS author_avatar_key, u.updated_at AS author_updated_at
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE ${where}
       ORDER BY p.created_at DESC
       LIMIT ? OFFSET ?`,
    ).bind(...params, limit, offset),
  ]);

  const total = Number(
    (countRes.results as Array<{ total: number }> | undefined)?.[0]?.total ?? 0,
  );
  const posts = ((rowsRes.results ?? []) as AdminPostRow[]).map(mapPost);
  return { posts, total };
}

export async function adminDeletePost(
  env: Env,
  postId: string,
): Promise<{ ok: true }> {
  const existing = await env.DB.prepare(
    "SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(postId)
    .first<{ id: string }>();
  if (!existing) throw new HttpError(404, "POST_NOT_FOUND", "帖子不存在。");
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ?",
    ).bind(now, now, postId),
    env.DB.prepare("DELETE FROM reposts WHERE thread_post_id = ?").bind(postId),
    env.DB.prepare("DELETE FROM notifications WHERE post_id = ?").bind(postId),
  ]);
  await clearMediaReferences(env, "post", [postId]);
  return { ok: true };
}

export async function listAdminUsers(
  env: Env,
  url: URL,
): Promise<{ users: AdminUserItem[]; total: number }> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  const filter = url.searchParams.get("filter")?.trim() ?? "all";
  const limit = clampInt(url.searchParams.get("limit"), 50, 1, 100);
  const offset = clampInt(url.searchParams.get("offset"), 0, 0, 1_000_000);
  const nowMs = Date.now();

  const conditions = ["u.deleted_at IS NULL"];
  const params: unknown[] = [];

  if (q) {
    const like = `%${escapeLike(q)}%`;
    conditions.push(
      "(u.handle LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }
  if (filter === "verified") conditions.push("u.verified = 1");
  else if (filter === "suspended")
    conditions.push("u.suspended_at IS NOT NULL");
  else if (filter === "admin") conditions.push("u.role = 'admin'");

  const where = conditions.join(" AND ");
  const [countRes, rowsRes] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM users u WHERE ${where}`).bind(
      ...params,
    ),
    env.DB.prepare(
      `SELECT
         u.id, u.handle, u.name, u.email, u.role, u.verified, u.suspended_at,
         u.avatar_media_id, u.avatar_key, u.updated_at, u.created_at,
         (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id AND p.deleted_at IS NULL) AS post_count,
         (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS follower_count,
         (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS session_count
       FROM users u
       WHERE ${where}
       ORDER BY u.created_at DESC
       LIMIT ? OFFSET ?`,
    ).bind(nowMs, ...params, limit, offset),
  ]);

  const total = Number(
    (countRes.results as Array<{ total: number }> | undefined)?.[0]?.total ?? 0,
  );
  const users = ((rowsRes.results ?? []) as AdminUserRow[]).map(mapUser);
  return { users, total };
}

export async function adminUpdateUser(
  env: Env,
  adminId: string,
  targetUserId: string,
  input: { verified?: unknown; role?: unknown; suspended?: unknown },
): Promise<AdminUserItem> {
  const row = await env.DB.prepare(
    "SELECT id, handle, role, verified, suspended_at FROM users WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(targetUserId)
    .first<{
      id: string;
      handle: string;
      role: string;
      verified: number;
      suspended_at: string | null;
    }>();
  if (!row) throw new HttpError(404, "USER_NOT_FOUND", "用户不存在。");

  const nextVerified =
    typeof input.verified === "boolean"
      ? input.verified
        ? 1
        : 0
      : row.verified;
  const nextRole =
    input.role === "admin" || input.role === "user" ? input.role : row.role;
  const nextSuspended =
    typeof input.suspended === "boolean"
      ? input.suspended
        ? new Date().toISOString()
        : null
      : row.suspended_at;

  if (targetUserId === adminId) {
    if (nextRole !== "admin") {
      throw new HttpError(
        400,
        "CANNOT_SELF_DEMOTE",
        "不能撤销自己的管理员权限。",
      );
    }
    if (nextSuspended) {
      throw new HttpError(400, "CANNOT_SELF_SUSPEND", "不能停用自己的账号。");
    }
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE users
       SET verified = ?, role = ?, suspended_at = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(nextVerified, nextRole, nextSuspended, now, targetUserId),
  ];
  if (nextSuspended) {
    statements.push(
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(
        targetUserId,
      ),
    );
  }
  await env.DB.batch(statements);
  await clearProfileCache(env, row.handle);

  const updated = await env.DB.prepare(
    `SELECT
       u.id, u.handle, u.name, u.email, u.role, u.verified, u.suspended_at,
       u.avatar_media_id, u.avatar_key, u.updated_at, u.created_at,
       (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id AND p.deleted_at IS NULL) AS post_count,
       (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS follower_count,
       (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS session_count
     FROM users u
     WHERE u.id = ?`,
  )
    .bind(Date.now(), targetUserId)
    .first<AdminUserRow>();
  if (!updated) throw new HttpError(404, "USER_NOT_FOUND", "用户不存在。");
  return mapUser(updated);
}

export async function adminRevokeUserSessions(
  env: Env,
  adminId: string,
  adminSessionId: string,
  targetUserId: string,
): Promise<{ ok: true }> {
  const existing = await env.DB.prepare(
    "SELECT id FROM users WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(targetUserId)
    .first<{ id: string }>();
  if (!existing) throw new HttpError(404, "USER_NOT_FOUND", "用户不存在。");

  if (targetUserId === adminId) {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?")
      .bind(targetUserId, adminSessionId)
      .run();
  } else {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?")
      .bind(targetUserId)
      .run();
  }
  return { ok: true };
}

export async function listAdminComments(
  env: Env,
  url: URL,
): Promise<{ comments: AdminCommentItem[]; total: number }> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  const handle = url.searchParams.get("handle")?.trim().replace(/^@/, "") ?? "";
  const postId = url.searchParams.get("postId")?.trim() ?? "";
  const limit = clampInt(url.searchParams.get("limit"), 50, 1, 100);
  const offset = clampInt(url.searchParams.get("offset"), 0, 0, 1_000_000);

  const conditions = ["c.deleted_at IS NULL", "p.deleted_at IS NULL"];
  const params: unknown[] = [];

  if (q) {
    const like = `%${escapeLike(q)}%`;
    conditions.push(
      "(c.text LIKE ? ESCAPE '\\' OR u.handle LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }
  if (handle) {
    conditions.push("u.handle_key = ?");
    params.push(usernameKey(handle));
  }
  if (postId) {
    conditions.push("c.post_id = ?");
    params.push(postId);
  }

  const where = conditions.join(" AND ");
  const [countRes, rowsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       JOIN users u ON u.id = c.author_id
       WHERE ${where}`,
    ).bind(...params),
    env.DB.prepare(
      `SELECT
         c.id, c.post_id, c.text, c.media_json, c.created_at,
         p.slug AS post_slug, p.text AS post_text,
         pa.handle AS post_author_handle,
         u.id AS author_id, u.handle AS author_handle, u.name AS author_name,
         u.verified AS author_verified, u.avatar_media_id AS author_avatar_media_id,
         u.avatar_key AS author_avatar_key, u.updated_at AS author_updated_at
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       JOIN users pa ON pa.id = p.author_id
       JOIN users u ON u.id = c.author_id
       WHERE ${where}
       ORDER BY c.created_at DESC
       LIMIT ? OFFSET ?`,
    ).bind(...params, limit, offset),
  ]);

  const total = Number(
    (countRes.results as Array<{ total: number }> | undefined)?.[0]?.total ?? 0,
  );
  const comments = ((rowsRes.results ?? []) as AdminCommentRow[]).map(
    mapComment,
  );
  return { comments, total };
}

export async function adminDeleteComment(
  env: Env,
  commentId: string,
): Promise<{ ok: true; postId: string }> {
  const row = await env.DB.prepare(
    "SELECT id, post_id FROM comments WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(commentId)
    .first<{ id: string; post_id: string }>();
  if (!row) throw new HttpError(404, "COMMENT_NOT_FOUND", "回复不存在。");

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE comments SET deleted_at = ? WHERE id = ?").bind(
      now,
      commentId,
    ),
    env.DB.prepare("DELETE FROM notifications WHERE comment_id = ?").bind(
      commentId,
    ),
  ]);
  await clearMediaReferences(env, "comment", [commentId]);
  return { ok: true, postId: row.post_id };
}

export async function listAdminAnnouncements(
  env: Env,
): Promise<{ announcements: AdminAnnouncementItem[] }> {
  const result = await env.DB.prepare(
    `SELECT
       CASE
         WHEN instr(event_key, '/') > 0 THEN substr(event_key, 1, instr(event_key, '/') - 1)
         ELSE event_key
       END AS batch_key,
       MIN(data_json) AS data_json,
       COUNT(*) AS recipient_count,
       MAX(created_at) AS created_at
     FROM notifications
     WHERE type = 'system' AND event_key LIKE 'announce:%'
     GROUP BY batch_key
     ORDER BY created_at DESC
     LIMIT 20`,
  ).all<{
    batch_key: string;
    data_json: string;
    recipient_count: number;
    created_at: string;
  }>();

  const announcements: AdminAnnouncementItem[] = (result.results ?? []).map(
    (row) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(row.data_json) as Record<string, unknown>;
      } catch {}
      return {
        eventKey: row.batch_key,
        title:
          typeof parsed.title === "string" ? parsed.title : "FXTeR 官方通知",
        body: typeof parsed.body === "string" ? parsed.body : "",
        href: typeof parsed.href === "string" ? parsed.href : null,
        recipientCount: Number(row.recipient_count ?? 0),
        createdAt: row.created_at,
      };
    },
  );
  return { announcements };
}

export async function sendAdminAnnouncement(
  env: Env,
  input: {
    title?: unknown;
    body?: unknown;
    href?: unknown;
    target?: unknown;
    handle?: unknown;
  },
): Promise<{ sent: number; announcement: AdminAnnouncementItem }> {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const rawHref = typeof input.href === "string" ? input.href.trim() : "";
  const target = input.target === "handle" ? "handle" : "all";
  const rawHandle =
    typeof input.handle === "string"
      ? input.handle.trim().replace(/^@/, "")
      : "";

  if (!title || [...title].length > 80) {
    throw new HttpError(
      400,
      "INVALID_ANNOUNCEMENT",
      "公告标题需在 1～80 字之间。",
    );
  }
  if (!body || [...body].length > 500) {
    throw new HttpError(
      400,
      "INVALID_ANNOUNCEMENT",
      "公告内容需在 1～500 字之间。",
    );
  }
  let href: string | null = null;
  if (rawHref) {
    if (!rawHref.startsWith("/") && !rawHref.startsWith("https://")) {
      throw new HttpError(
        400,
        "INVALID_ANNOUNCEMENT",
        "跳转链接必须以 / 或 https:// 开头。",
      );
    }
    href = rawHref.slice(0, 300);
  }

  let recipientIds: string[] = [];
  if (target === "handle") {
    if (!rawHandle) {
      throw new HttpError(400, "USER_REQUIRED", "请填写目标用户 @handle。");
    }
    const targetUser = await env.DB.prepare(
      "SELECT id FROM users WHERE handle_key = ? AND deleted_at IS NULL",
    )
      .bind(usernameKey(rawHandle))
      .first<{ id: string }>();
    if (!targetUser) {
      throw new HttpError(404, "USER_NOT_FOUND", "找不到指定的目标用户。");
    }
    recipientIds = [targetUser.id];
  } else {
    const users = await env.DB.prepare(
      "SELECT id FROM users WHERE deleted_at IS NULL AND suspended_at IS NULL",
    ).all<{ id: string }>();
    recipientIds = (users.results ?? []).map((u) => u.id);
  }

  const now = new Date().toISOString();
  const batchKey = `announce:${Date.now()}:${randomID().slice(0, 8)}`;
  const dataJson = JSON.stringify({
    title,
    body,
    ...(href ? { href } : {}),
  });

  // 分批寫入 D1（每批 50 筆），每名接收者配唯一 event_key 避免 UNIQUE 衝突
  const CHUNK_SIZE = 50;
  for (let i = 0; i < recipientIds.length; i += CHUNK_SIZE) {
    const slice = recipientIds.slice(i, i + CHUNK_SIZE);
    await env.DB.batch(
      slice.map((recipientId) =>
        env.DB.prepare(
          `INSERT INTO notifications (
             id, recipient_id, actor_id, type, post_id, comment_id,
             event_key, data_json, created_at
           ) VALUES (?, ?, NULL, 'system', NULL, NULL, ?, ?, ?)`,
        ).bind(
          randomID(),
          recipientId,
          `${batchKey}/${recipientId}`,
          dataJson,
          now,
        ),
      ),
    );
  }

  return {
    sent: recipientIds.length,
    announcement: {
      eventKey: batchKey,
      title,
      body,
      href,
      recipientCount: recipientIds.length,
      createdAt: now,
    },
  };
}

// ── 內容強控（可見性切換 / 批次操作） ──

function parseVisibilityOrThrow(raw: unknown): PostVisibility {
  if (raw === "public" || raw === "mutual" || raw === "private") return raw;
  throw new HttpError(400, "INVALID_VISIBILITY", "无效的可见性选项。");
}

function sanitizeIds(raw: unknown, max = 100): string[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      unique.add(item.trim());
      if (unique.size >= max) break;
    }
  }
  return [...unique];
}

export async function adminUpdatePostVisibility(
  env: Env,
  postId: string,
  visibilityRaw: unknown,
): Promise<{ ok: true; visibility: PostVisibility }> {
  const visibility = parseVisibilityOrThrow(visibilityRaw);
  const existing = await env.DB.prepare(
    "SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(postId)
    .first<{ id: string }>();
  if (!existing) throw new HttpError(404, "POST_NOT_FOUND", "帖子不存在。");

  await env.DB.prepare(
    "UPDATE posts SET visibility = ?, updated_at = ? WHERE id = ?",
  )
    .bind(visibility, new Date().toISOString(), postId)
    .run();
  return { ok: true, visibility };
}

export async function adminBatchPosts(
  env: Env,
  idsRaw: unknown,
  actionRaw: unknown,
): Promise<{ affected: number }> {
  const ids = sanitizeIds(idsRaw, 100);
  if (!ids.length) {
    throw new HttpError(400, "NO_IDS", "请先选择要操作的帖子。");
  }
  const action = String(actionRaw ?? "");
  const now = new Date().toISOString();
  const placeholders = ids.map(() => "?").join(", ");

  if (action === "delete") {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE posts SET deleted_at = ?, updated_at = ?
         WHERE deleted_at IS NULL AND id IN (${placeholders})`,
      ).bind(now, now, ...ids),
      env.DB.prepare(
        `DELETE FROM reposts WHERE thread_post_id IN (${placeholders})`,
      ).bind(...ids),
      env.DB.prepare(
        `DELETE FROM notifications WHERE post_id IN (${placeholders})`,
      ).bind(...ids),
    ]);
    await clearMediaReferences(env, "post", ids);
    return { affected: ids.length };
  }

  const visibility = parseVisibilityOrThrow(action);
  await env.DB.prepare(
    `UPDATE posts SET visibility = ?, updated_at = ?
     WHERE deleted_at IS NULL AND id IN (${placeholders})`,
  )
    .bind(visibility, now, ...ids)
    .run();
  return { affected: ids.length };
}

export async function adminBatchDeleteComments(
  env: Env,
  idsRaw: unknown,
): Promise<{ affected: number; postIds: string[] }> {
  const ids = sanitizeIds(idsRaw, 100);
  if (!ids.length) {
    throw new HttpError(400, "NO_IDS", "请先选择要删除的回复。");
  }
  const placeholders = ids.map(() => "?").join(", ");
  const rows = await env.DB.prepare(
    `SELECT id, post_id FROM comments WHERE deleted_at IS NULL AND id IN (${placeholders})`,
  )
    .bind(...ids)
    .all<{ id: string; post_id: string }>();

  const targets = rows.results ?? [];
  if (!targets.length) return { affected: 0, postIds: [] };

  const targetIds = targets.map((r) => r.id);
  const targetPlaceholders = targetIds.map(() => "?").join(", ");
  const now = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE comments SET deleted_at = ? WHERE id IN (${targetPlaceholders})`,
    ).bind(now, ...targetIds),
    env.DB.prepare(
      `DELETE FROM notifications WHERE comment_id IN (${targetPlaceholders})`,
    ).bind(...targetIds),
  ]);
  await clearMediaReferences(env, "comment", targetIds);

  const postIds = [...new Set(targets.map((r) => r.post_id))];
  return { affected: targetIds.length, postIds };
}

// ── 回收站（查詢 / 還原 / 徹底物理刪除） ──

export async function listAdminTrash(
  env: Env,
  typeRaw: string | null,
): Promise<{
  type: "posts" | "comments" | "users";
  posts?: AdminTrashPostItem[];
  comments?: AdminTrashCommentItem[];
  users?: AdminTrashUserItem[];
}> {
  const type =
    typeRaw === "comments" || typeRaw === "users" ? typeRaw : "posts";

  if (type === "posts") {
    const res = await env.DB.prepare(
      `SELECT
         p.id, p.slug, p.text, p.media_json, p.visibility, p.created_at, p.deleted_at,
         u.id AS author_id, u.handle AS author_handle, u.name AS author_name,
         u.avatar_media_id AS author_avatar_media_id, u.avatar_key AS author_avatar_key,
         u.updated_at AS author_updated_at
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.deleted_at IS NOT NULL
       ORDER BY p.deleted_at DESC
       LIMIT 60`,
    ).all<{
      id: string;
      slug: string;
      text: string;
      media_json: string | null;
      visibility: string | null;
      created_at: string;
      deleted_at: string;
      author_id: string;
      author_handle: string;
      author_name: string;
      author_avatar_media_id: string | null;
      author_avatar_key: string | null;
      author_updated_at: string;
    }>();
    return {
      type,
      posts: (res.results ?? []).map((row) => ({
        id: row.id,
        slug: row.slug,
        text: row.text,
        visibility: normalizeVisibility(row.visibility),
        mediaCount: parseMedia(row.media_json)?.length ?? 0,
        createdAt: row.created_at,
        deletedAt: row.deleted_at,
        author: {
          id: row.author_id,
          handle: row.author_handle,
          name: row.author_name,
          avatarUrl: buildAvatarUrl({
            handle: row.author_handle,
            avatarKey: row.author_avatar_key,
            avatarMediaId: row.author_avatar_media_id,
            updatedAt: row.author_updated_at,
          }),
        },
      })),
    };
  }

  if (type === "comments") {
    const res = await env.DB.prepare(
      `SELECT
         c.id, c.post_id, c.text, c.media_json, c.created_at, c.deleted_at,
         p.slug AS post_slug,
         pa.handle AS post_author_handle,
         u.id AS author_id, u.handle AS author_handle, u.name AS author_name,
         u.avatar_media_id AS author_avatar_media_id, u.avatar_key AS author_avatar_key,
         u.updated_at AS author_updated_at
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       JOIN users pa ON pa.id = p.author_id
       JOIN users u ON u.id = c.author_id
       WHERE c.deleted_at IS NOT NULL
       ORDER BY c.deleted_at DESC
       LIMIT 60`,
    ).all<{
      id: string;
      post_id: string;
      text: string;
      media_json: string | null;
      created_at: string;
      deleted_at: string;
      post_slug: string;
      post_author_handle: string;
      author_id: string;
      author_handle: string;
      author_name: string;
      author_avatar_media_id: string | null;
      author_avatar_key: string | null;
      author_updated_at: string;
    }>();
    return {
      type,
      comments: (res.results ?? []).map((row) => ({
        id: row.id,
        postId: row.post_id,
        postSlug: row.post_slug,
        postAuthorHandle: row.post_author_handle,
        text: row.text,
        mediaCount: parseMedia(row.media_json)?.length ?? 0,
        createdAt: row.created_at,
        deletedAt: row.deleted_at,
        author: {
          id: row.author_id,
          handle: row.author_handle,
          name: row.author_name,
          avatarUrl: buildAvatarUrl({
            handle: row.author_handle,
            avatarKey: row.author_avatar_key,
            avatarMediaId: row.author_avatar_media_id,
            updatedAt: row.author_updated_at,
          }),
        },
      })),
    };
  }

  const res = await env.DB.prepare(
    `SELECT id, handle, name, email, created_at, deleted_at,
            avatar_media_id, avatar_key, updated_at
     FROM users
     WHERE deleted_at IS NOT NULL
     ORDER BY deleted_at DESC
     LIMIT 60`,
  ).all<{
    id: string;
    handle: string;
    name: string;
    email: string;
    created_at: string;
    deleted_at: string;
    avatar_media_id: string | null;
    avatar_key: string | null;
    updated_at: string;
  }>();
  return {
    type,
    users: (res.results ?? []).map((row) => ({
      id: row.id,
      handle: row.handle,
      name: row.name,
      email: row.email,
      createdAt: row.created_at,
      deletedAt: row.deleted_at,
      avatarUrl: buildAvatarUrl({
        handle: row.handle,
        avatarKey: row.avatar_key,
        avatarMediaId: row.avatar_media_id,
        updatedAt: row.updated_at,
      }),
    })),
  };
}

export async function adminRestoreTrash(
  env: Env,
  typeRaw: unknown,
  id: string,
): Promise<{ ok: true; postId?: string }> {
  const now = new Date().toISOString();
  if (typeRaw === "posts") {
    const row = await env.DB.prepare(
      "SELECT id, media_json FROM posts WHERE id = ? AND deleted_at IS NOT NULL",
    )
      .bind(id)
      .first<{ id: string; media_json: string | null }>();
    if (!row) throw new HttpError(404, "NOT_FOUND", "回收站中未找到该帖子。");
    await env.DB.prepare(
      "UPDATE posts SET deleted_at = NULL, updated_at = ? WHERE id = ?",
    )
      .bind(now, id)
      .run();
    const mediaIds = (parseMedia(row.media_json) ?? []).map((m) => m.id);
    if (mediaIds.length) {
      await syncMediaReferences(env, "post", id, mediaIds);
    }
    return { ok: true };
  }

  if (typeRaw === "comments") {
    const row = await env.DB.prepare(
      "SELECT id, post_id, media_json FROM comments WHERE id = ? AND deleted_at IS NOT NULL",
    )
      .bind(id)
      .first<{ id: string; post_id: string; media_json: string | null }>();
    if (!row) throw new HttpError(404, "NOT_FOUND", "回收站中未找到该评论。");
    await env.DB.prepare("UPDATE comments SET deleted_at = NULL WHERE id = ?")
      .bind(id)
      .run();
    const mediaIds = (parseMedia(row.media_json) ?? []).map((m) => m.id);
    if (mediaIds.length) {
      await syncMediaReferences(env, "comment", id, mediaIds);
    }
    return { ok: true, postId: row.post_id };
  }

  if (typeRaw === "users") {
    const row = await env.DB.prepare(
      "SELECT id, handle FROM users WHERE id = ? AND deleted_at IS NOT NULL",
    )
      .bind(id)
      .first<{ id: string; handle: string }>();
    if (!row) throw new HttpError(404, "NOT_FOUND", "回收站中未找到该账号。");
    await env.DB.prepare(
      "UPDATE users SET deleted_at = NULL, updated_at = ? WHERE id = ?",
    )
      .bind(now, id)
      .run();
    await clearProfileCache(env, row.handle);
    return { ok: true };
  }

  throw new HttpError(400, "INVALID_TRASH_TYPE", "无效的回收站类型。");
}

export async function adminPurgeTrash(
  env: Env,
  typeRaw: string,
  id: string,
): Promise<{ ok: true }> {
  if (typeRaw === "posts") {
    const row = await env.DB.prepare(
      "SELECT id FROM posts WHERE id = ? AND deleted_at IS NOT NULL",
    )
      .bind(id)
      .first<{ id: string }>();
    if (!row) throw new HttpError(404, "NOT_FOUND", "回收站中未找到该帖子。");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM notifications WHERE post_id = ?").bind(id),
      env.DB.prepare("DELETE FROM bookmarks WHERE post_id = ?").bind(id),
      env.DB.prepare("DELETE FROM likes WHERE post_id = ?").bind(id),
      env.DB.prepare(
        "DELETE FROM reposts WHERE post_id = ? OR thread_post_id = ?",
      ).bind(id, id),
      env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(id),
      env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id),
    ]);
    await clearMediaReferences(env, "post", [id]);
    return { ok: true };
  }

  if (typeRaw === "comments") {
    const row = await env.DB.prepare(
      "SELECT id FROM comments WHERE id = ? AND deleted_at IS NOT NULL",
    )
      .bind(id)
      .first<{ id: string }>();
    if (!row) throw new HttpError(404, "NOT_FOUND", "回收站中未找到该评论。");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM notifications WHERE comment_id = ?").bind(id),
      env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id),
    ]);
    await clearMediaReferences(env, "comment", [id]);
    return { ok: true };
  }

  if (typeRaw === "users") {
    const row = await env.DB.prepare(
      "SELECT id, handle FROM users WHERE id = ? AND deleted_at IS NOT NULL",
    )
      .bind(id)
      .first<{ id: string; handle: string }>();
    if (!row) throw new HttpError(404, "NOT_FOUND", "回收站中未找到该账号。");
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id).run();
    await clearProfileCache(env, row.handle);
    return { ok: true };
  }

  throw new HttpError(400, "INVALID_TRASH_TYPE", "无效的回收站类型。");
}

// ── 媒體審查牆（全站媒體預覽 / 物理刪除 / 孤兒清理） ──

export async function listAdminMedia(
  env: Env,
  url: URL,
): Promise<{
  items: AdminMediaItem[];
  total: number;
  totalBytes: number;
  orphanCount: number;
}> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  const kind = url.searchParams.get("kind")?.trim() ?? "all";
  const limit = clampInt(url.searchParams.get("limit"), 40, 1, 100);
  const offset = clampInt(url.searchParams.get("offset"), 0, 0, 10_000);

  const conditions = ["m.status = 'ready'"];
  const params: unknown[] = [];

  if (q) {
    const like = `%${escapeLike(q)}%`;
    conditions.push(
      "(m.original_name LIKE ? ESCAPE '\\' OR m.id LIKE ? ESCAPE '\\' OR u.handle LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like, like);
  }
  if (kind === "gif") {
    conditions.push("m.content_type = 'image/gif'");
  } else if (kind === "video") {
    conditions.push("m.content_type LIKE 'video/%'");
  } else if (kind === "image") {
    conditions.push(
      "m.content_type LIKE 'image/%' AND m.content_type != 'image/gif'",
    );
  } else if (kind === "orphan") {
    conditions.push(
      "NOT EXISTS (SELECT 1 FROM media_references mr WHERE mr.media_id = m.id)",
    );
  }

  const where = conditions.join(" AND ");
  const [summaryRes, countRes, rowsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         COALESCE(SUM(m.byte_size), 0) AS total_bytes,
         SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM media_references mr WHERE mr.media_id = m.id) THEN 1 ELSE 0 END) AS orphan_count
       FROM media_objects m
       WHERE m.status = 'ready'`,
    ),
    env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM media_objects m
       JOIN users u ON u.id = m.owner_id
       WHERE ${where}`,
    ).bind(...params),
    env.DB.prepare(
      `SELECT
         m.id, m.original_name, m.content_type, m.byte_size, m.created_at,
         u.id AS owner_id, u.handle AS owner_handle, u.name AS owner_name,
         (SELECT COUNT(*) FROM media_references mr WHERE mr.media_id = m.id) AS ref_count
       FROM media_objects m
       JOIN users u ON u.id = m.owner_id
       WHERE ${where}
       ORDER BY m.created_at DESC
       LIMIT ? OFFSET ?`,
    ).bind(...params, limit, offset),
  ]);

  const summary = (
    summaryRes.results as
      Array<{ total_bytes: number; orphan_count: number }> | undefined
  )?.[0];
  const total = Number(
    (countRes.results as Array<{ total: number }> | undefined)?.[0]?.total ?? 0,
  );
  const rows = (rowsRes.results ?? []) as Array<{
    id: string;
    original_name: string;
    content_type: string;
    byte_size: number;
    created_at: string;
    owner_id: string;
    owner_handle: string;
    owner_name: string;
    ref_count: number;
  }>;

  return {
    total,
    totalBytes: Number(summary?.total_bytes ?? 0),
    orphanCount: Number(summary?.orphan_count ?? 0),
    items: rows.map((row) => ({
      id: row.id,
      originalName: row.original_name,
      contentType: row.content_type,
      byteSize: Number(row.byte_size ?? 0),
      refCount: Number(row.ref_count ?? 0),
      isOrphan: Number(row.ref_count ?? 0) === 0,
      createdAt: row.created_at,
      previewUrl: `/admin-api/media/${encodeURIComponent(row.id)}/raw`,
      owner: {
        id: row.owner_id,
        handle: row.owner_handle,
        name: row.owner_name,
      },
    })),
  };
}

export async function getAdminMediaRaw(
  request: Request,
  env: Env,
  mediaId: string,
): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT id, object_key, content_type, byte_size FROM media_objects WHERE id = ?",
  )
    .bind(mediaId)
    .first<{
      id: string;
      object_key: string;
      content_type: string;
      byte_size: number;
    }>();
  if (!row) throw new HttpError(404, "MEDIA_NOT_FOUND", "媒体文件不存在。");

  const rangeHeader = request.headers.get("Range");
  const total = Number(row.byte_size ?? 0);
  const parsedRange = parseByteRange(rangeHeader, total);
  if (parsedRange === "invalid") {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }

  const object = parsedRange
    ? await env.MEDIA_CACHE.get(row.object_key, {
        range: {
          offset: parsedRange.start,
          length: parsedRange.end - parsedRange.start + 1,
        },
      })
    : await env.MEDIA_CACHE.get(row.object_key);
  if (!object) {
    throw new HttpError(404, "MEDIA_OBJECT_MISSING", "R2 中已不存在该文件。");
  }

  const headers = new Headers({
    "Content-Type": row.content_type || "application/octet-stream",
    "Cache-Control": "private, max-age=300",
    "Accept-Ranges": "bytes",
  });
  if (parsedRange) {
    const length = parsedRange.end - parsedRange.start + 1;
    headers.set("Content-Length", String(length));
    headers.set(
      "Content-Range",
      `bytes ${parsedRange.start}-${parsedRange.end}/${total}`,
    );
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
}

export async function adminDeleteMedia(
  env: Env,
  mediaId: string,
): Promise<{ ok: true }> {
  const row = await env.DB.prepare(
    "SELECT id, object_key FROM media_objects WHERE id = ?",
  )
    .bind(mediaId)
    .first<{ id: string; object_key: string }>();
  if (!row) throw new HttpError(404, "MEDIA_NOT_FOUND", "媒体文件不存在。");

  const refs = await env.DB.prepare(
    "SELECT entity_type, entity_id FROM media_references WHERE media_id = ?",
  )
    .bind(mediaId)
    .all<{ entity_type: string; entity_id: string }>();

  // 同步從引用該媒體的貼文／回覆 media_json 裡剔除，避免出現破圖
  for (const ref of refs.results ?? []) {
    if (ref.entity_type === "post" || ref.entity_type === "comment") {
      const table = ref.entity_type === "post" ? "posts" : "comments";
      const entity = await env.DB.prepare(
        `SELECT media_json FROM ${table} WHERE id = ?`,
      )
        .bind(ref.entity_id)
        .first<{ media_json: string | null }>();
      const list = parseMedia(entity?.media_json ?? null);
      if (list) {
        const next = list.filter((item) => item.id !== mediaId);
        await env.DB.prepare(`UPDATE ${table} SET media_json = ? WHERE id = ?`)
          .bind(next.length ? JSON.stringify(next) : null, ref.entity_id)
          .run();
      }
    } else if (ref.entity_type === "avatar") {
      await env.DB.prepare(
        "UPDATE users SET avatar_media_id = NULL WHERE id = ? AND avatar_media_id = ?",
      )
        .bind(ref.entity_id, mediaId)
        .run();
    }
  }

  try {
    await env.MEDIA_CACHE.delete(row.object_key);
  } catch {}

  await env.DB.batch([
    env.DB.prepare("DELETE FROM media_references WHERE media_id = ?").bind(
      mediaId,
    ),
    env.DB.prepare("DELETE FROM media_objects WHERE id = ?").bind(mediaId),
  ]);
  return { ok: true };
}

export async function adminPurgeOrphanMedia(
  env: Env,
): Promise<{ deletedCount: number; freedBytes: number }> {
  const res = await env.DB.prepare(
    `SELECT m.id, m.object_key, m.byte_size
     FROM media_objects m
     WHERE m.status = 'ready'
       AND NOT EXISTS (SELECT 1 FROM media_references mr WHERE mr.media_id = m.id)
     LIMIT 100`,
  ).all<{ id: string; object_key: string; byte_size: number }>();

  const orphans = res.results ?? [];
  if (!orphans.length) return { deletedCount: 0, freedBytes: 0 };

  let freedBytes = 0;
  for (const item of orphans) {
    freedBytes += Number(item.byte_size ?? 0);
    try {
      await env.MEDIA_CACHE.delete(item.object_key);
    } catch {}
  }

  const ids = orphans.map((o) => o.id);
  const placeholders = ids.map(() => "?").join(", ");
  await env.DB.prepare(
    `DELETE FROM media_objects WHERE id IN (${placeholders})`,
  )
    .bind(...ids)
    .run();

  return { deletedCount: ids.length, freedBytes };
}
