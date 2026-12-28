import type { Post, PostPoll } from "../../shared/contracts";
import { HttpError } from "../shared/http";
import type { Env } from "../shared/platform";

export interface NormalizedPollInput {
  options: string[];
  expiresAt: string;
}

export function normalizePollInput(raw: unknown): NormalizedPollInput | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as { options?: unknown; durationHours?: unknown };
  if (!Array.isArray(input.options)) return null;
  const options = input.options
    .map((item) =>
      typeof item === "string"
        ? item.replace(/\s+/g, " ").trim().slice(0, 60)
        : "",
    )
    .filter(Boolean);
  const unique = [...new Set(options)];
  if (unique.length < 2) {
    throw new HttpError(400, "INVALID_POLL", "投票至少需要 2 个不重复选项。");
  }
  if (unique.length > 4) {
    throw new HttpError(400, "INVALID_POLL", "投票最多支持 4 个选项。");
  }
  const rawHours = Number(input.durationHours ?? 24);
  const hours = Number.isFinite(rawHours)
    ? Math.min(Math.max(Math.round(rawHours), 1), 168)
    : 24;
  const expiresAt = new Date(Date.now() + hours * 3600_000).toISOString();
  return { options: unique, expiresAt };
}

export async function savePostPoll(
  env: Env,
  postId: string,
  poll: NormalizedPollInput,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO post_polls (post_id, options_json, expires_at)
     VALUES (?, ?, ?)`,
  )
    .bind(postId, JSON.stringify(poll.options), poll.expiresAt)
    .run();
}

export async function loadPollsMap(
  env: Env,
  postIds: string[],
  viewerId: string | null,
): Promise<Map<string, PostPoll>> {
  const unique = [...new Set(postIds.filter(Boolean))];
  const map = new Map<string, PostPoll>();
  if (!unique.length) return map;

  const placeholders = unique.map(() => "?").join(", ");
  const pollRows = await env.DB.prepare(
    `SELECT post_id, options_json, expires_at
     FROM post_polls
     WHERE post_id IN (${placeholders})`,
  )
    .bind(...unique)
    .all<{ post_id: string; options_json: string; expires_at: string }>();

  const rows = pollRows.results ?? [];
  if (!rows.length) return map;

  const activeIds = rows.map((r) => r.post_id);
  const activePlaceholders = activeIds.map(() => "?").join(", ");

  const queries: D1PreparedStatement[] = [
    env.DB.prepare(
      `SELECT post_id, option_index, COUNT(*) AS count
       FROM post_poll_votes
       WHERE post_id IN (${activePlaceholders})
       GROUP BY post_id, option_index`,
    ).bind(...activeIds),
  ];
  if (viewerId) {
    queries.push(
      env.DB.prepare(
        `SELECT post_id, option_index
         FROM post_poll_votes
         WHERE post_id IN (${activePlaceholders}) AND user_id = ?`,
      ).bind(...activeIds, viewerId),
    );
  }

  const results = await env.DB.batch(queries);
  const countRows = (results[0]?.results ?? []) as Array<{
    post_id: string;
    option_index: number;
    count: number;
  }>;
  const viewerRows = (results[1]?.results ?? []) as Array<{
    post_id: string;
    option_index: number;
  }>;

  const countsByPost = new Map<string, Map<number, number>>();
  for (const row of countRows) {
    let bucket = countsByPost.get(row.post_id);
    if (!bucket) {
      bucket = new Map();
      countsByPost.set(row.post_id, bucket);
    }
    bucket.set(Number(row.option_index), Number(row.count));
  }

  const viewerChoiceByPost = new Map<string, number>();
  for (const row of viewerRows) {
    viewerChoiceByPost.set(row.post_id, Number(row.option_index));
  }

  const nowMs = Date.now();
  for (const row of rows) {
    let labels: string[] = [];
    try {
      const parsed = JSON.parse(row.options_json);
      if (Array.isArray(parsed)) {
        labels = parsed.filter((x): x is string => typeof x === "string");
      }
    } catch {}
    if (labels.length < 2) continue;
    const bucket = countsByPost.get(row.post_id);
    const options = labels.map((text, idx) => ({
      text,
      votes: bucket?.get(idx) ?? 0,
    }));
    const totalVotes = options.reduce((sum, opt) => sum + opt.votes, 0);
    const expiresMs = Date.parse(row.expires_at);
    map.set(row.post_id, {
      options,
      totalVotes,
      expiresAt: row.expires_at,
      expired: Number.isFinite(expiresMs) ? expiresMs <= nowMs : false,
      viewerChoice: viewerChoiceByPost.has(row.post_id)
        ? viewerChoiceByPost.get(row.post_id)!
        : null,
    });
  }
  return map;
}

export async function attachPollsToPosts(
  env: Env,
  posts: Post[],
  viewerId: string | null,
): Promise<void> {
  const ids: string[] = [];
  for (const post of posts) {
    ids.push(post.id);
    if (post.source) ids.push(post.source.id);
  }
  if (!ids.length) return;
  const map = await loadPollsMap(env, ids, viewerId);
  if (!map.size) return;
  for (const post of posts) {
    const poll = map.get(post.id);
    if (poll) post.poll = poll;
    if (post.source) {
      const sourcePoll = map.get(post.source.id);
      if (sourcePoll) post.source.poll = sourcePoll;
    }
  }
}

export async function voteOnPoll(
  env: Env,
  userId: string,
  postId: string,
  optionIndexRaw: unknown,
): Promise<PostPoll> {
  const optionIndex = Number(optionIndexRaw);
  const poll = await env.DB.prepare(
    `SELECT pp.post_id, pp.options_json, pp.expires_at
     FROM post_polls pp
     JOIN posts p ON p.id = pp.post_id
     WHERE pp.post_id = ? AND p.deleted_at IS NULL`,
  )
    .bind(postId)
    .first<{ post_id: string; options_json: string; expires_at: string }>();
  if (!poll) throw new HttpError(404, "POLL_NOT_FOUND", "投票不存在。");

  const expiresMs = Date.parse(poll.expires_at);
  if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
    throw new HttpError(400, "POLL_EXPIRED", "该投票已截止。");
  }

  let labels: string[] = [];
  try {
    labels = JSON.parse(poll.options_json) as string[];
  } catch {}
  if (
    !Number.isInteger(optionIndex) ||
    optionIndex < 0 ||
    optionIndex >= labels.length
  ) {
    throw new HttpError(400, "INVALID_OPTION", "投票选项无效。");
  }

  await env.DB.prepare(
    `INSERT INTO post_poll_votes (post_id, user_id, option_index, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id, user_id) DO NOTHING`,
  )
    .bind(postId, userId, optionIndex, new Date().toISOString())
    .run();

  const updated = (await loadPollsMap(env, [postId], userId)).get(postId);
  if (!updated) throw new HttpError(404, "POLL_NOT_FOUND", "投票不存在。");
  return updated;
}
