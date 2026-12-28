import type { Env } from "../shared/platform";
import { usernameKey } from "./usernames";

export function buildAvatarUrl(input: {
  handle: string;
  avatarKey: string | null;
  avatarMediaId: string | null;
  updatedAt: string;
}): string | null {
  if (input.avatarKey) {
    return `/avatars/${encodeURIComponent(input.handle)}?v=${encodeURIComponent(input.updatedAt)}`;
  }
  return input.avatarMediaId
    ? `/media/${encodeURIComponent(input.avatarMediaId)}`
    : null;
}

export function buildHeaderUrl(input: {
  handle: string;
  updatedAt: string;
  exists: boolean;
}): string | null {
  return input.exists
    ? `/headers/${encodeURIComponent(input.handle)}?v=${encodeURIComponent(input.updatedAt)}`
    : null;
}

const MEDIA_META_TTL_SECONDS = 600;

export function headerMetaCacheKey(handle: string): string {
  return `meta:header:${usernameKey(handle)}`;
}

export function profileBgMetaCacheKey(handle: string): string {
  return `meta:profile-bg:${usernameKey(handle)}`;
}

export function headerObjectKey(handle: string): string {
  return `headers/${usernameKey(handle)}.avif`;
}

export async function headerExists(env: Env, handle: string): Promise<boolean> {
  const cacheKey = headerMetaCacheKey(handle);
  if (env.KV) {
    try {
      const cached = await env.KV.get(cacheKey);
      if (cached === "1") return true;
      if (cached === "0") return false;
    } catch {
      // KV 異常時回退到 R2
    }
  }
  try {
    const exists = Boolean(await env.MEDIA_CACHE.head(headerObjectKey(handle)));
    if (env.KV) {
      await env.KV.put(cacheKey, exists ? "1" : "0", {
        expirationTtl: MEDIA_META_TTL_SECONDS,
      }).catch(() => {});
    }
    return exists;
  } catch (error) {
    console.error("header lookup failed", handle, error);
    return false;
  }
}

export function profileBgObjectKey(handle: string): string {
  return `profile-backgrounds/${usernameKey(handle)}`;
}

export function buildProfileBgUrl(input: {
  handle: string;
  updatedAt: string;
  exists: boolean;
}): string | null {
  return input.exists
    ? `/backgrounds/${encodeURIComponent(input.handle)}?v=${encodeURIComponent(input.updatedAt)}`
    : null;
}

export async function profileBgExists(
  env: Env,
  handle: string,
): Promise<boolean> {
  const cacheKey = profileBgMetaCacheKey(handle);
  if (env.KV) {
    try {
      const cached = await env.KV.get(cacheKey);
      if (cached === "1") return true;
      if (cached === "0") return false;
    } catch {
      // KV 異常時回退到 R2
    }
  }
  try {
    const exists = Boolean(
      await env.MEDIA_CACHE.head(profileBgObjectKey(handle)),
    );
    if (env.KV) {
      await env.KV.put(cacheKey, exists ? "1" : "0", {
        expirationTtl: MEDIA_META_TTL_SECONDS,
      }).catch(() => {});
    }
    return exists;
  } catch (error) {
    console.error("profile background lookup failed", handle, error);
    return false;
  }
}
