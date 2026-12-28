import { apiRequest } from "../core/http";
import type {
  AdminAnnouncementItem,
  AdminCommentItem,
  AdminMediaItem,
  AdminOverview,
  AdminPostItem,
  AdminRedeemCodeItem,
  AdminTrashCommentItem,
  AdminTrashPostItem,
  AdminTrashUserItem,
  AdminUserItem,
  PostVisibility,
  VerifiedStoreConfig,
} from "../core/types";
import { buildQuery } from "./upload";

export function getAdminOverview(): Promise<AdminOverview> {
  return apiRequest<AdminOverview>("/admin-api/overview");
}

export function getAdminPosts(options?: {
  q?: string;
  handle?: string;
  visibility?: string;
  limit?: number;
  offset?: number;
}): Promise<{ posts: AdminPostItem[]; total: number }> {
  const query = buildQuery({
    q: options?.q?.trim() || null,
    handle: options?.handle?.trim() || null,
    visibility: options?.visibility || null,
    limit: options?.limit ? String(options.limit) : null,
    offset: options?.offset ? String(options.offset) : null,
  });
  return apiRequest(`/admin-api/posts${query ? `?${query}` : ""}`);
}

export function adminDeletePost(postId: string): Promise<{ ok: true }> {
  return apiRequest(`/admin-api/posts/${encodeURIComponent(postId)}`, {
    method: "DELETE",
  });
}

export function adminUpdatePostVisibility(
  postId: string,
  visibility: PostVisibility,
): Promise<{ ok: true; visibility: PostVisibility }> {
  return apiRequest(`/admin-api/posts/${encodeURIComponent(postId)}`, {
    method: "PATCH",
    body: JSON.stringify({ visibility }),
  });
}

export function adminBatchPosts(
  ids: string[],
  action: "delete" | PostVisibility,
): Promise<{ affected: number }> {
  return apiRequest("/admin-api/posts/batch", {
    method: "POST",
    body: JSON.stringify({ ids, action }),
  });
}

export function getAdminUsers(options?: {
  q?: string;
  filter?: string;
  limit?: number;
  offset?: number;
}): Promise<{ users: AdminUserItem[]; total: number }> {
  const query = buildQuery({
    q: options?.q?.trim() || null,
    filter: options?.filter && options.filter !== "all" ? options.filter : null,
    limit: options?.limit ? String(options.limit) : null,
    offset: options?.offset ? String(options.offset) : null,
  });
  return apiRequest(`/admin-api/users${query ? `?${query}` : ""}`);
}

export function adminUpdateUser(
  userId: string,
  patch: { verified?: boolean; role?: "user" | "admin"; suspended?: boolean },
): Promise<{ user: AdminUserItem }> {
  return apiRequest(`/admin-api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function adminRevokeUserSessions(userId: string): Promise<{ ok: true }> {
  return apiRequest(
    `/admin-api/users/${encodeURIComponent(userId)}/revoke-sessions`,
    { method: "POST" },
  );
}

export function adminImpersonateUser(userId: string): Promise<{
  ok: true;
  target: { id: string; handle: string; name: string };
}> {
  return apiRequest(
    `/admin-api/users/${encodeURIComponent(userId)}/impersonate`,
    { method: "POST" },
  );
}

export function getAdminComments(options?: {
  q?: string;
  handle?: string;
  postId?: string;
  limit?: number;
  offset?: number;
}): Promise<{ comments: AdminCommentItem[]; total: number }> {
  const query = buildQuery({
    q: options?.q?.trim() || null,
    handle: options?.handle?.trim() || null,
    postId: options?.postId?.trim() || null,
    limit: options?.limit ? String(options.limit) : null,
    offset: options?.offset ? String(options.offset) : null,
  });
  return apiRequest(`/admin-api/comments${query ? `?${query}` : ""}`);
}

export function adminDeleteComment(commentId: string): Promise<{ ok: true }> {
  return apiRequest(`/admin-api/comments/${encodeURIComponent(commentId)}`, {
    method: "DELETE",
  });
}

export function adminBatchDeleteComments(
  ids: string[],
): Promise<{ affected: number }> {
  return apiRequest("/admin-api/comments/batch", {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
}

export function getAdminTrash(type: "posts" | "comments" | "users"): Promise<{
  type: "posts" | "comments" | "users";
  posts?: AdminTrashPostItem[];
  comments?: AdminTrashCommentItem[];
  users?: AdminTrashUserItem[];
}> {
  return apiRequest(`/admin-api/trash?type=${encodeURIComponent(type)}`);
}

export function adminRestoreTrash(
  type: "posts" | "comments" | "users",
  id: string,
): Promise<{ ok: true }> {
  return apiRequest("/admin-api/trash/restore", {
    method: "POST",
    body: JSON.stringify({ type, id }),
  });
}

export function adminPurgeTrash(
  type: "posts" | "comments" | "users",
  id: string,
): Promise<{ ok: true }> {
  return apiRequest(
    `/admin-api/trash/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export function getAdminMedia(options?: {
  q?: string;
  kind?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  items: AdminMediaItem[];
  total: number;
  totalBytes: number;
  orphanCount: number;
}> {
  const query = buildQuery({
    q: options?.q?.trim() || null,
    kind: options?.kind && options.kind !== "all" ? options.kind : null,
    limit: options?.limit ? String(options.limit) : null,
    offset: options?.offset ? String(options.offset) : null,
  });
  return apiRequest(`/admin-api/media${query ? `?${query}` : ""}`);
}

export function adminDeleteMedia(mediaId: string): Promise<{ ok: true }> {
  return apiRequest(`/admin-api/media/${encodeURIComponent(mediaId)}`, {
    method: "DELETE",
  });
}

export function adminPurgeOrphanMedia(): Promise<{
  deletedCount: number;
  freedBytes: number;
}> {
  return apiRequest("/admin-api/media/purge-orphans", { method: "POST" });
}

export function getAdminAnnouncements(): Promise<{
  announcements: AdminAnnouncementItem[];
}> {
  return apiRequest("/admin-api/announcements");
}

export function sendAdminAnnouncement(payload: {
  title: string;
  body: string;
  href?: string;
  target: "all" | "handle";
  handle?: string;
}): Promise<{ sent: number; announcement: AdminAnnouncementItem }> {
  return apiRequest("/admin-api/announcements", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getAdminRedeemCodes(): Promise<{
  codes: AdminRedeemCodeItem[];
  config: VerifiedStoreConfig;
}> {
  return apiRequest("/admin-api/redeem-codes");
}

export function generateAdminRedeemCodes(payload: {
  count: number;
  durationDays: number;
  note: string;
}): Promise<{ codes: AdminRedeemCodeItem[] }> {
  return apiRequest("/admin-api/redeem-codes", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteAdminRedeemCode(code: string): Promise<{ ok: true }> {
  return apiRequest(`/admin-api/redeem-codes/${encodeURIComponent(code)}`, {
    method: "DELETE",
  });
}

export function saveAdminVerifiedConfig(
  payload: VerifiedStoreConfig,
): Promise<{ config: VerifiedStoreConfig }> {
  return apiRequest("/admin-api/verified-config", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}
