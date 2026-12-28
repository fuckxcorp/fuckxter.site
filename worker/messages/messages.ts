import { MAX_DM_CHARS } from "../../shared/rich-text";
import { buildAvatarUrl } from "../accounts/avatar";
import { canViewUserList, getUserPresence } from "../accounts/extras";
import { usernameKey } from "../accounts/usernames";
import { isBlockedBetween } from "../accounts/users";
import { parseMedia } from "../posts/queries";
import { randomID } from "../shared/crypto";
import { decodePairCursor, encodeCursor } from "../shared/cursor";
import { HttpError } from "../shared/http";
import { enqueueNotification } from "../shared/jobs";
import type { Env } from "../shared/platform";

const THREAD_PAGE_SIZE = 50;
const THREAD_LIST_LIMIT = 100;

interface PersonRow {
  id: string;
  handle: string;
  name: string;
  verified: number;
  avatar_key: string | null;
  avatar_media_id: string | null;
  updated_at: string;
  last_active_at?: string | null;
  online_status_visibility?: string;
  dm_read_receipts?: number;
}

interface ThreadRow extends PersonRow {
  thread_id: string;
  last_message_at: string;
  last_body: string | null;
  last_sender_id: string | null;
  last_created_at: string | null;
  unread: number;
  mutual: number;
}

interface MessageRow {
  id: string;
  body: string;
  media_json?: string | null;
  sender_id: string;
  created_at: string;
  read_at: string | null;
}

interface ThreadIdRow {
  id: string;
}

const PERSON_COLUMNS = `
  o.id,
  o.handle,
  o.name,
  o.verified,
  o.avatar_key,
  o.avatar_media_id,
  o.updated_at,
  o.last_active_at,
  o.online_status_visibility,
  o.dm_read_receipts
`;

function serializePerson(row: PersonRow) {
  return {
    id: row.id,
    handle: row.handle,
    name: row.name,
    verified: Boolean(row.verified),
    avatarUrl: buildAvatarUrl({
      handle: row.handle,
      avatarKey: row.avatar_key,
      avatarMediaId: row.avatar_media_id,
      updatedAt: row.updated_at,
    }),
  };
}

function pairFor(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

async function findPerson(env: Env, handle: string) {
  const normalized = usernameKey(handle);
  if (!normalized) {
    throw new HttpError(400, "INVALID_HANDLE", "用户名无效。");
  }
  const person = await env.DB.prepare(
    `SELECT ${PERSON_COLUMNS} FROM users o WHERE o.handle_key = ? AND o.deleted_at IS NULL`,
  )
    .bind(normalized)
    .first<PersonRow>();
  if (!person) {
    throw new HttpError(404, "USER_NOT_FOUND", "用户不存在。");
  }
  return person;
}

async function findThreadID(
  env: Env,
  lowId: string,
  highId: string,
): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT id FROM dm_threads WHERE user_low_id = ? AND user_high_id = ?",
  )
    .bind(lowId, highId)
    .first<ThreadIdRow>();
  return row?.id ?? null;
}

export async function dmGate(
  env: Env,
  fromId: string,
  toId: string,
): Promise<{ allowed: boolean; policy: string; reason: string | null }> {
  const row = await env.DB.prepare(
    `SELECT
       u.dm_policy AS policy,
       EXISTS(
         SELECT 1 FROM follows f
         WHERE f.follower_id = ? AND f.followee_id = u.id
       ) AS viewer_follows,
       EXISTS(
         SELECT 1 FROM follows f
         WHERE f.follower_id = u.id AND f.followee_id = ?
       ) AS target_follows
     FROM users u WHERE u.id = ? AND u.deleted_at IS NULL`,
  )
    .bind(fromId, fromId, toId)
    .first<{
      policy: string;
      viewer_follows: number;
      target_follows: number;
    }>();
  const policy = row?.policy ?? "everyone";
  if (!row) return { allowed: false, policy, reason: "用户不存在。" };
  if (policy === "nobody") {
    return { allowed: false, policy, reason: "对方不接收私信。" };
  }
  if (policy === "mutual" && !(row.viewer_follows && row.target_follows)) {
    return {
      allowed: false,
      policy,
      reason: "对方只接收互相关注的人发来的私信。",
    };
  }
  return { allowed: true, policy, reason: null };
}

interface ThreadContextRow extends PersonRow {
  blocked: number;
  thread_id: string | null;
}

async function loadThreadContext(env: Env, userId: string, handle: string) {
  const normalized = usernameKey(handle);
  if (!normalized) {
    throw new HttpError(400, "INVALID_HANDLE", "用户名无效。");
  }
  const row = await env.DB.prepare(
    `SELECT ${PERSON_COLUMNS},
       EXISTS(
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = ? AND b.blocked_id = o.id)
            OR (b.blocker_id = o.id AND b.blocked_id = ?)
       ) AS blocked,
       (
         SELECT t.id FROM dm_threads t
         WHERE (t.user_low_id = ? AND t.user_high_id = o.id)
            OR (t.user_low_id = o.id AND t.user_high_id = ?)
       ) AS thread_id
     FROM users o
     WHERE o.handle_key = ? AND o.deleted_at IS NULL`,
  )
    .bind(userId, userId, userId, userId, normalized)
    .first<ThreadContextRow>();
  if (!row) {
    throw new HttpError(404, "USER_NOT_FOUND", "用户不存在。");
  }
  return {
    person: row,
    blocked: Boolean(row.blocked),
    threadId: row.thread_id,
  };
}

export async function listConversations(env: Env, userId: string) {
  const rows = await env.DB.prepare(
    `SELECT
       t.id AS thread_id,
       t.last_message_at,
       ${PERSON_COLUMNS},
       m.body AS last_body,
       m.sender_id AS last_sender_id,
       m.created_at AS last_created_at,
       (
         SELECT COUNT(*) FROM dm_messages um
         WHERE um.thread_id = t.id
           AND um.sender_id != ?
           AND um.read_at IS NULL
       ) AS unread,
       (
         EXISTS(SELECT 1 FROM follows f1 WHERE f1.follower_id = ? AND f1.followee_id = o.id)
         AND EXISTS(SELECT 1 FROM follows f2 WHERE f2.follower_id = o.id AND f2.followee_id = ?)
       ) AS mutual
     FROM dm_threads t
     JOIN users o
       ON o.id = CASE WHEN t.user_low_id = ? THEN t.user_high_id ELSE t.user_low_id END
     LEFT JOIN dm_messages m
       ON m.id = (
         SELECT id FROM dm_messages
         WHERE thread_id = t.id
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       )
     WHERE t.user_low_id = ? OR t.user_high_id = ?
     ORDER BY t.last_message_at DESC
     LIMIT ?`,
  )
    .bind(userId, userId, userId, userId, userId, userId, THREAD_LIST_LIMIT)
    .all<ThreadRow>();

  const list = rows.results ?? [];
  const presences = await Promise.all(
    list.map((row) => {
      const vis = row.online_status_visibility ?? "everyone";
      const canSee =
        vis === "everyone" || (vis === "mutual" && Boolean(row.mutual));
      return canSee
        ? getUserPresence(env, row.id, row.last_active_at ?? null)
        : Promise.resolve(null);
    }),
  );

  return list.map((row, i) => ({
    id: row.thread_id,
    other: serializePerson(row),
    otherPresence: presences[i],
    lastMessageAt: row.last_message_at,
    unread: Number(row.unread ?? 0),
    lastMessage:
      row.last_body === null || row.last_created_at === null
        ? null
        : {
            body: row.last_body,
            mine: row.last_sender_id === userId,
            createdAt: row.last_created_at,
          },
  }));
}

export async function listMessageSuggestions(
  env: Env,
  userId: string,
  limit = 24,
) {
  const rows = await env.DB.prepare(
    `SELECT
       ${PERSON_COLUMNS},
       EXISTS(
         SELECT 1 FROM follows back
         WHERE back.follower_id = o.id AND back.followee_id = ?
       ) AS mutual,
       EXISTS(
         SELECT 1 FROM dm_threads t
         WHERE (t.user_low_id = ? AND t.user_high_id = o.id)
            OR (t.user_high_id = ? AND t.user_low_id = o.id)
       ) AS has_thread,
       (
         o.dm_policy = 'everyone'
         OR (
           o.dm_policy = 'mutual'
           AND EXISTS(
             SELECT 1 FROM follows back
             WHERE back.follower_id = o.id AND back.followee_id = ?
           )
         )
       ) AS can_dm
     FROM follows f
     JOIN users o ON o.id = f.followee_id
     WHERE f.follower_id = ?
       AND o.deleted_at IS NULL
       AND NOT EXISTS(
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = ? AND b.blocked_id = o.id)
            OR (b.blocker_id = o.id AND b.blocked_id = ?)
       )
     ORDER BY mutual DESC, has_thread ASC, o.handle_key ASC
     LIMIT ?`,
  )
    .bind(
      userId,
      userId,
      userId,
      userId,
      userId,
      userId,
      userId,
      Math.min(Math.max(limit, 1), 50),
    )
    .all<PersonRow & { mutual: number; has_thread: number; can_dm: number }>();

  return (rows.results ?? []).map((row) => ({
    ...serializePerson(row),
    mutual: Boolean(row.mutual),
    hasThread: Boolean(row.has_thread),
    canDm: Boolean(row.can_dm),
  }));
}

export async function getConversation(
  env: Env,
  userId: string,
  handle: string,
  before: string | null = null,
  after: string | null = null,
) {
  if (before && after) {
    throw new HttpError(400, "INVALID_CURSOR", "翻页参数无效。");
  }
  const person = await findPerson(env, handle);
  if (person.id === userId) {
    throw new HttpError(400, "SELF_MESSAGE", "不能和自己私信。");
  }
  if (await isBlockedBetween(env, userId, person.id)) {
    throw new HttpError(403, "BLOCKED", "你们之间存在拉黑关系，无法私信。");
  }
  const [low, high] = pairFor(userId, person.id);
  const [threadId, selfRow, canViewPresence] = await Promise.all([
    findThreadID(env, low, high),
    env.DB.prepare("SELECT dm_read_receipts FROM users WHERE id = ? LIMIT 1")
      .bind(userId)
      .first<{ dm_read_receipts?: number }>(),
    canViewUserList(env, userId, person.id, person.online_status_visibility),
  ]);
  const readReceiptsEnabled =
    selfRow?.dm_read_receipts !== 0 && person.dm_read_receipts !== 0;
  const [page, gate, userPresence] = await Promise.all([
    threadId
      ? loadMessages(env, threadId, userId, before, after, readReceiptsEnabled)
      : Promise.resolve({
          messages: [],
          nextCursor: null,
          latestCursor: null,
          nextAfter: null,
        }),
    dmGate(env, userId, person.id),
    canViewPresence
      ? getUserPresence(env, person.id, person.last_active_at ?? null)
      : Promise.resolve(null),
  ]);
  const messages = page.messages;

  return {
    user: serializePerson(person),
    userPresence,
    readReceiptsEnabled,
    ...page,
    unread: messages.filter((message) => !message.mine && !message.read).length,
    canSend: gate.allowed,
    dmPolicy: gate.policy,
    hint: gate.reason,
  };
}

async function loadMessages(
  env: Env,
  threadId: string,
  userId: string,
  before: string | null,
  after: string | null,
  readReceiptsEnabled = true,
) {
  const cursor = before || after;
  const values = cursor ? decodePairCursor(cursor) : null;
  const rows = await env.DB.prepare(
    `SELECT id, body, media_json, sender_id, created_at, read_at FROM dm_messages
    WHERE thread_id = ? ${values ? `AND (created_at, id) ${after ? ">" : "<"} (?, ?)` : ""}
    ORDER BY created_at ${after ? "ASC" : "DESC"}, id ${after ? "ASC" : "DESC"} LIMIT ?`,
  )
    .bind(threadId, ...(values ?? []), THREAD_PAGE_SIZE + 1)
    .all<MessageRow>();
  const selected = (rows.results ?? []).slice(0, THREAD_PAGE_SIZE);
  const more = (rows.results?.length ?? 0) > THREAD_PAGE_SIZE;
  if (!after) selected.reverse();
  const first = selected[0];
  const last = selected.at(-1);
  return {
    messages: selected.map((row) => {
      const mine = row.sender_id === userId;
      const showReceipt = !mine || readReceiptsEnabled;
      return {
        id: row.id,
        body: row.body,
        media: parseMedia(row.media_json ?? null),
        createdAt: row.created_at,
        mine,
        read: showReceipt ? row.read_at !== null : false,
        readAt: showReceipt ? row.read_at : null,
      };
    }),
    nextCursor:
      !after && more && first ? encodeCursor(first.created_at, first.id) : null,
    latestCursor: last ? encodeCursor(last.created_at, last.id) : after,
    nextAfter:
      after && more && last ? encodeCursor(last.created_at, last.id) : null,
  };
}

export async function sendMessage(
  env: Env,
  sender: { id: string; handle: string },
  handle: string,
  text: string,
  scheduleBackground: (promise: Promise<unknown>) => void,
  mediaIDs: string[] = [],
) {
  const body = text.trim();
  if (!body && mediaIDs.length === 0) {
    throw new HttpError(400, "EMPTY_MESSAGE", "私信内容不能为空。");
  }
  if ([...body].length > MAX_DM_CHARS) {
    throw new HttpError(
      400,
      "MESSAGE_TOO_LONG",
      `私信内容不能超过 ${MAX_DM_CHARS} 个字。`,
    );
  }
  if (mediaIDs.length > 4) {
    throw new HttpError(400, "TOO_MANY_MEDIA", "单条私信最多发送 4 张图片。");
  }

  let mediaJson: string | null = null;
  if (mediaIDs.length) {
    const media = await Promise.all(
      mediaIDs.map((mediaID) =>
        env.DB.prepare(
          `SELECT id, original_name, content_type, byte_size
           FROM media_objects
           WHERE id = ? AND owner_id = ? AND status = 'ready'`,
        )
          .bind(mediaID, sender.id)
          .first<{
            id: string;
            original_name: string;
            content_type: string;
            byte_size: number;
          }>(),
      ),
    );
    if (media.some((item) => !item)) {
      throw new HttpError(400, "INVALID_MEDIA", "媒体不存在或不属于该用户。");
    }
    mediaJson = JSON.stringify(
      media.map((item) => ({
        id: item!.id,
        url: `/media/${encodeURIComponent(item!.id)}`,
        alt: item!.original_name,
        contentType: item!.content_type,
        byteSize: Number(item!.byte_size),
      })),
    );
  }

  const {
    person,
    blocked,
    threadId: existingThreadId,
  } = await loadThreadContext(env, sender.id, handle);
  if (person.id === sender.id) {
    throw new HttpError(400, "SELF_MESSAGE", "不能和自己私信。");
  }
  if (blocked) {
    throw new HttpError(403, "BLOCKED", "你们之间存在拉黑关系，无法私信。");
  }
  const gate = await dmGate(env, sender.id, person.id);
  if (!gate.allowed) {
    throw new HttpError(
      403,
      "DM_NOT_ALLOWED",
      gate.reason ?? "对方不接收私信。",
    );
  }

  const now = new Date().toISOString();
  let threadId = existingThreadId;
  if (!threadId) {
    const [low, high] = pairFor(sender.id, person.id);
    const candidate = randomID();
    const created = await env.DB.prepare(
      `INSERT INTO dm_threads (id, user_low_id, user_high_id, created_at, last_message_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_low_id, user_high_id) DO NOTHING`,
    )
      .bind(candidate, low, high, now, now)
      .run();
    threadId =
      Number(created.meta?.changes ?? 0) > 0
        ? candidate
        : ((await findThreadID(env, low, high)) ?? candidate);
  }

  const messageId = randomID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO dm_messages (id, thread_id, sender_id, body, media_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(messageId, threadId, sender.id, body, mediaJson, now),
    env.DB.prepare(
      "UPDATE dm_threads SET last_message_at = ? WHERE id = ?",
    ).bind(now, threadId),
  ]);

  const realtime = env.DM_HUB
    ? env.DM_HUB.get(env.DM_HUB.idFromName(person.id))
        .fetch(
          new Request("https://dm-hub/publish", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "message",
              from: sender.handle,
              fromId: sender.id,
            }),
          }),
        )
        .then((response) => {
          if (!response.ok) {
            throw new Error(`Realtime publish ${response.status}`);
          }
        })
        .catch((error: unknown) => {
          console.error("Private message realtime publish failed", error);
        })
    : Promise.resolve();

  scheduleBackground(
    Promise.all([
      enqueueNotification(env, {
        recipientId: person.id,
        actorId: sender.id,
        type: "system",
        eventKey: `message:${messageId}`,
        data: {
          title: "新私信",
          body: body
            ? body.length > 80
              ? `${body.slice(0, 80)}…`
              : body
            : "[图片/GIF]",
          handle: sender.handle,
        },
      }).catch((error: unknown) => {
        console.error("Private message notification enqueue failed", error);
      }),
      realtime,
    ]),
  );

  const selfRow = await env.DB.prepare(
    "SELECT dm_read_receipts FROM users WHERE id = ? LIMIT 1",
  )
    .bind(sender.id)
    .first<{ dm_read_receipts?: number }>();
  const readReceiptsEnabled =
    selfRow?.dm_read_receipts !== 0 && person.dm_read_receipts !== 0;
  const page = await loadMessages(
    env,
    threadId,
    sender.id,
    null,
    null,
    readReceiptsEnabled,
  );
  const messages = page.messages;
  return {
    user: serializePerson(person),
    readReceiptsEnabled,
    ...page,
    unread: messages.filter((message) => !message.mine && !message.read).length,
  };
}

export async function markConversationRead(
  env: Env,
  reader: { id: string; handle: string; dm_read_receipts?: number },
  handle: string,
  scheduleBackground?: (promise: Promise<unknown>) => void,
): Promise<void> {
  const person = await findPerson(env, handle);
  const [low, high] = pairFor(reader.id, person.id);
  const threadId = await findThreadID(env, low, high);
  if (!threadId) return;
  const now = new Date().toISOString();
  const result = await env.DB.prepare(
    `UPDATE dm_messages SET read_at = ?
     WHERE thread_id = ? AND sender_id != ? AND read_at IS NULL`,
  )
    .bind(now, threadId, reader.id)
    .run();
  const changed = Number(result.meta?.changes ?? 0);
  const bothAllowReceipts =
    reader.dm_read_receipts !== 0 && person.dm_read_receipts !== 0;
  if (changed > 0 && bothAllowReceipts && env.DM_HUB) {
    const push = env.DM_HUB.get(env.DM_HUB.idFromName(person.id))
      .fetch(
        new Request("https://dm-hub/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "read",
            from: reader.handle,
            readAt: now,
          }),
        }),
      )
      .catch(() => {});
    if (scheduleBackground) scheduleBackground(push);
    else await push;
  }
}

export async function recallMessage(
  env: Env,
  userId: string,
  handle: string,
  messageId: string,
) {
  const { person, blocked, threadId } = await loadThreadContext(
    env,
    userId,
    handle,
  );
  if (person.id === userId) {
    throw new HttpError(400, "SELF_MESSAGE", "不能和自己私信。");
  }
  if (blocked) {
    throw new HttpError(403, "BLOCKED", "你们之间存在拉黑关系，无法私信。");
  }
  if (!threadId) {
    throw new HttpError(404, "MESSAGE_NOT_FOUND", "私信不存在。");
  }

  const removed = await env.DB.prepare(
    "DELETE FROM dm_messages WHERE id = ? AND thread_id = ? AND sender_id = ?",
  )
    .bind(messageId, threadId, userId)
    .run();
  if (!Number(removed.meta?.changes ?? 0)) {
    throw new HttpError(404, "MESSAGE_NOT_FOUND", "私信不存在。");
  }

  const latest = await env.DB.prepare(
    `SELECT created_at FROM dm_messages
     WHERE thread_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
  )
    .bind(threadId)
    .first<{ created_at: string }>();
  if (latest) {
    await env.DB.prepare(
      "UPDATE dm_threads SET last_message_at = ? WHERE id = ?",
    )
      .bind(latest.created_at, threadId)
      .run();
  } else {
    await env.DB.prepare("DELETE FROM dm_threads WHERE id = ?")
      .bind(threadId)
      .run();
  }

  const selfRow = await env.DB.prepare(
    "SELECT dm_read_receipts FROM users WHERE id = ? LIMIT 1",
  )
    .bind(userId)
    .first<{ dm_read_receipts?: number }>();
  const readReceiptsEnabled =
    selfRow?.dm_read_receipts !== 0 && person.dm_read_receipts !== 0;
  const page = latest
    ? await loadMessages(env, threadId, userId, null, null, readReceiptsEnabled)
    : { messages: [], nextCursor: null, latestCursor: null, nextAfter: null };
  const messages = page.messages;
  return {
    user: serializePerson(person),
    readReceiptsEnabled,
    ...page,
    unread: messages.filter((message) => !message.mine && !message.read).length,
  };
}

export async function countUnreadMessages(
  env: Env,
  userId: string,
): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total
     FROM dm_messages m
     JOIN dm_threads t ON t.id = m.thread_id
     WHERE m.sender_id != ?
       AND m.read_at IS NULL
       AND (t.user_low_id = ? OR t.user_high_id = ?)`,
  )
    .bind(userId, userId, userId)
    .first<{ total: number }>();
  return Number(row?.total ?? 0);
}
