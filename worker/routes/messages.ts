import { requireUser } from "../accounts/security";
import {
  countUnreadMessages,
  getConversation,
  listConversations,
  listMessageSuggestions,
  markConversationRead,
  recallMessage,
  sendMessage,
} from "../messages/messages";
import { HttpError, json, readJson } from "../shared/http";
import { limitAction } from "../shared/rate-limit";
import { isStringArray, segment } from "../shared/router";
import type { RouteHandler } from "../shared/router";
import { usernameKey } from "../accounts/usernames";

export const messageRoutes: RouteHandler = async ({
  request,
  env,
  url,
  parts,
  method,
  context,
}) => {
  if (parts[1] !== "dm") return null;
  const user = await requireUser(request, env);

  if (parts.length === 3 && parts[2] === "live" && method === "GET") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      throw new HttpError(426, "UPGRADE_REQUIRED", "需要 WebSocket 连接。");
    }
    const hub = env.DM_HUB.get(env.DM_HUB.idFromName(user.id));
    return hub.fetch(new Request("https://dm-hub/connect", request));
  }

  if (parts[2] !== "threads") return null;

  if (parts.length === 3 && method === "GET") {
    const [threads, unread, suggestions] = await Promise.all([
      listConversations(env, user.id),
      countUnreadMessages(env, user.id),
      listMessageSuggestions(env, user.id),
    ]);
    return json({ threads, unread, suggestions }, request, env);
  }

  if (parts.length === 4) {
    const handle = segment(parts, 3);
    if (method === "GET") {
      const conversation = await getConversation(
        env,
        user.id,
        handle,
        url.searchParams.get("before"),
        url.searchParams.get("after"),
      );
      return json(
        { ...conversation, unread: await countUnreadMessages(env, user.id) },
        request,
        env,
      );
    }
    if (method === "POST") {
      const body = await readJson<{ text?: unknown; mediaIDs?: unknown }>(
        request,
      );
      if (body.text !== undefined && typeof body.text !== "string") {
        throw new HttpError(400, "INVALID_MESSAGE", "私信内容无效。");
      }
      if (body.mediaIDs !== undefined && !isStringArray(body.mediaIDs, 4)) {
        throw new HttpError(400, "INVALID_MEDIA", "图片引用无效。");
      }
      await limitAction(env, request, user, "message");
      return json(
        await sendMessage(
          env,
          user,
          handle,
          typeof body.text === "string" ? body.text : "",
          (promise) => context.waitUntil(promise),
          body.mediaIDs ?? [],
        ),
        request,
        env,
        { status: 201 },
      );
    }
  }

  if (parts.length === 5 && parts[4] === "typing" && method === "POST") {
    const handle = segment(parts, 3);
    const target = await env.DB.prepare(
      "SELECT id FROM users WHERE handle_key = ? AND deleted_at IS NULL",
    )
      .bind(usernameKey(handle))
      .first<{ id: string }>();
    if (target && target.id !== user.id && env.DM_HUB) {
      context.waitUntil(
        env.DM_HUB.get(env.DM_HUB.idFromName(target.id))
          .fetch(
            new Request("https://dm-hub/publish", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                type: "typing",
                from: user.handle,
                fromId: user.id,
              }),
            }),
          )
          .catch(() => {}),
      );
    }
    return json({ ok: true }, request, env);
  }

  if (parts.length === 5 && parts[4] === "read" && method === "POST") {
    await limitAction(env, request, user, "interact");
    await markConversationRead(env, user, segment(parts, 3), (promise) =>
      context.waitUntil(promise),
    );
    return json(
      { unread: await countUnreadMessages(env, user.id) },
      request,
      env,
    );
  }

  if (parts.length === 5 && method === "DELETE") {
    await limitAction(env, request, user, "interact");
    const handle = segment(parts, 3);
    return json(
      await recallMessage(env, user.id, handle, segment(parts, 4)),
      request,
      env,
    );
  }

  return null;
};
