import {
  deleteRedeemCode,
  generateRedeemCodes,
  getVerifiedStoreConfig,
  listRedeemCodes,
  setVerifiedStoreConfig,
} from "../accounts/extras";
import { requireAdmin, startImpersonation } from "../accounts/security";
import {
  adminBatchDeleteComments,
  adminBatchPosts,
  adminDeleteComment,
  adminDeleteMedia,
  adminDeletePost,
  adminPurgeOrphanMedia,
  adminPurgeTrash,
  adminRestoreTrash,
  adminRevokeUserSessions,
  adminUpdatePostVisibility,
  adminUpdateUser,
  getAdminMediaRaw,
  getAdminOverview,
  listAdminAnnouncements,
  listAdminComments,
  listAdminMedia,
  listAdminPosts,
  listAdminTrash,
  listAdminUsers,
  sendAdminAnnouncement,
} from "../admin/service";
import { publishPostStats } from "../posts/posts";
import { corsHeaders, json, readJson } from "../shared/http";
import { segment, withCookie } from "../shared/router";
import type { RouteHandler } from "../shared/router";

export const adminRoutes: RouteHandler = async ({
  request,
  env,
  url,
  parts,
  method,
  context,
}) => {
  if (parts[1] !== "admin-api") return null;

  const admin = await requireAdmin(request, env);

  if (parts.length === 3 && parts[2] === "overview" && method === "GET") {
    return json(await getAdminOverview(env), request, env);
  }

  if (parts[2] === "posts") {
    if (parts.length === 3 && method === "GET") {
      return json(await listAdminPosts(env, url), request, env);
    }
    if (parts.length === 4 && parts[3] === "batch" && method === "POST") {
      const body = await readJson<{ ids?: unknown; action?: unknown }>(request);
      return json(
        await adminBatchPosts(env, body.ids, body.action),
        request,
        env,
      );
    }
    if (parts.length === 4 && method === "PATCH") {
      const body = await readJson<{ visibility?: unknown }>(request);
      return json(
        await adminUpdatePostVisibility(
          env,
          segment(parts, 3),
          body.visibility,
        ),
        request,
        env,
      );
    }
    if (parts.length === 4 && method === "DELETE") {
      return json(await adminDeletePost(env, segment(parts, 3)), request, env);
    }
  }

  if (parts[2] === "users") {
    if (parts.length === 3 && method === "GET") {
      return json(await listAdminUsers(env, url), request, env);
    }
    if (parts.length === 4 && method === "PATCH") {
      const body = await readJson<{
        verified?: unknown;
        role?: unknown;
        suspended?: unknown;
      }>(request);
      return json(
        {
          user: await adminUpdateUser(env, admin.id, segment(parts, 3), body),
        },
        request,
        env,
      );
    }
    if (
      parts.length === 5 &&
      parts[4] === "revoke-sessions" &&
      method === "POST"
    ) {
      return json(
        await adminRevokeUserSessions(
          env,
          admin.id,
          admin.session_id,
          segment(parts, 3),
        ),
        request,
        env,
      );
    }
    if (parts.length === 5 && parts[4] === "impersonate" && method === "POST") {
      const result = await startImpersonation(
        request,
        env,
        admin,
        segment(parts, 3),
      );
      const response = json({ ok: true, target: result.target }, request, env);
      return withCookie(
        withCookie(response, result.sessionCookie),
        result.returnCookie,
      );
    }
  }

  if (parts[2] === "comments") {
    if (parts.length === 3 && method === "GET") {
      return json(await listAdminComments(env, url), request, env);
    }
    if (parts.length === 4 && parts[3] === "batch" && method === "POST") {
      const body = await readJson<{ ids?: unknown }>(request);
      const result = await adminBatchDeleteComments(env, body.ids);
      for (const postId of result.postIds) {
        context.waitUntil(publishPostStats(env, postId));
      }
      return json({ affected: result.affected }, request, env);
    }
    if (parts.length === 4 && method === "DELETE") {
      const result = await adminDeleteComment(env, segment(parts, 3));
      context.waitUntil(publishPostStats(env, result.postId));
      return json({ ok: true }, request, env);
    }
  }

  if (parts[2] === "trash") {
    if (parts.length === 3 && method === "GET") {
      return json(
        await listAdminTrash(env, url.searchParams.get("type")),
        request,
        env,
      );
    }
    if (parts.length === 4 && parts[3] === "restore" && method === "POST") {
      const body = await readJson<{ type?: unknown; id?: unknown }>(request);
      const result = await adminRestoreTrash(
        env,
        body.type,
        String(body.id ?? ""),
      );
      if (result.postId) {
        context.waitUntil(publishPostStats(env, result.postId));
      }
      return json({ ok: true }, request, env);
    }
    if (parts.length === 5 && method === "DELETE") {
      return json(
        await adminPurgeTrash(env, segment(parts, 3), segment(parts, 4)),
        request,
        env,
      );
    }
  }

  if (parts[2] === "media") {
    if (parts.length === 3 && method === "GET") {
      return json(await listAdminMedia(env, url), request, env);
    }
    if (
      parts.length === 4 &&
      parts[3] === "purge-orphans" &&
      method === "POST"
    ) {
      return json(await adminPurgeOrphanMedia(env), request, env);
    }
    if (parts.length === 5 && parts[4] === "raw" && method === "GET") {
      const rawResponse = await getAdminMediaRaw(
        request,
        env,
        segment(parts, 3),
      );
      const cors = corsHeaders(request, env);
      for (const [k, v] of Object.entries(cors)) {
        rawResponse.headers.set(k, v);
      }
      return rawResponse;
    }
    if (parts.length === 4 && method === "DELETE") {
      return json(await adminDeleteMedia(env, segment(parts, 3)), request, env);
    }
  }

  if (parts[2] === "announcements" && parts.length === 3) {
    if (method === "GET") {
      return json(await listAdminAnnouncements(env), request, env);
    }
    if (method === "POST") {
      const body = await readJson<{
        title?: unknown;
        body?: unknown;
        href?: unknown;
        target?: unknown;
        handle?: unknown;
      }>(request);
      return json(await sendAdminAnnouncement(env, body), request, env, {
        status: 201,
      });
    }
  }

  if (parts[2] === "redeem-codes") {
    if (parts.length === 3 && method === "GET") {
      const [codes, config] = await Promise.all([
        listRedeemCodes(env),
        getVerifiedStoreConfig(env),
      ]);
      return json({ codes, config }, request, env);
    }
    if (parts.length === 3 && method === "POST") {
      const body = await readJson<{
        count?: unknown;
        durationDays?: unknown;
        note?: unknown;
      }>(request);
      return json(
        { codes: await generateRedeemCodes(env, admin.id, body) },
        request,
        env,
        { status: 201 },
      );
    }
    if (parts.length === 4 && method === "DELETE") {
      return json(await deleteRedeemCode(env, segment(parts, 3)), request, env);
    }
  }

  if (
    parts[2] === "verified-config" &&
    parts.length === 3 &&
    method === "PUT"
  ) {
    const body = await readJson<{
      sponsorUrl?: unknown;
      sponsorNote?: unknown;
    }>(request);
    return json(
      { config: await setVerifiedStoreConfig(env, body) },
      request,
      env,
    );
  }

  return null;
};
