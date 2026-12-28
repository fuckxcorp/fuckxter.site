import type { Env } from "../shared/platform";
import { headerMetaCacheKey, profileBgMetaCacheKey } from "./avatar";
import { usernameKey } from "./usernames";

const TTL = 60;

const key = (handle: string) => `profile:${usernameKey(handle)}`;

export async function getCachedProfile<T>(
  env: Env,
  handle: string,
): Promise<T | null> {
  if (!env.KV) return null;
  const value = await env.KV.get(key(handle));
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    await env.KV.delete(key(handle));
    return null;
  }
}

export async function cacheProfile(
  env: Env,
  handle: string,
  profile: unknown,
): Promise<void> {
  if (!env.KV) return;
  await env.KV.put(key(handle), JSON.stringify(profile), {
    expirationTtl: TTL,
  });
}

export async function clearProfileCache(
  env: Env,
  ...handles: string[]
): Promise<void> {
  if (!env.KV) return;
  await Promise.all(
    handles.flatMap((handle) => [
      env.KV.delete(key(handle)),
      env.KV.delete(headerMetaCacheKey(handle)),
      env.KV.delete(profileBgMetaCacheKey(handle)),
    ]),
  );
}
