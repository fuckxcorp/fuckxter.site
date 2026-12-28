import type { SecurityProof } from "../accounts/accounts";
import {
  beginTwoFactor,
  changeEmail,
  changePassword,
  confirmTwoFactor,
  replaceRecoveryCodes,
  requestAccountDeletion,
  updateDmPolicy,
  updateProfile,
} from "../accounts/accounts";
import {
  addMutedWord,
  deleteMutedWord,
  exportUserArchive,
  getCreatorAnalytics,
  listActiveSessions,
  listMutedWords,
  recordUserPresence,
  redeemVerifiedCode,
  revokeOtherSessions,
  revokeUserSession,
  setPinnedPost,
  startFreeTrial,
  updateListPrivacy,
  updateUserCosmetics,
} from "../accounts/extras";
import {
  beginPasskeyRegistration,
  deletePasskey,
  finishPasskeyRegistration,
  listPasskeys,
  renamePasskey,
} from "../accounts/passkey";
import { testStorageConnection } from "../accounts/s3";
import {
  accountFromRow,
  clearSessionCookie,
  createSession,
  requireUser,
  touchSessionMeta,
} from "../accounts/security";
import { clearAvatar, clearHeader } from "../accounts/users";
import {
  clearProfileBg,
  uploadAvatar,
  uploadHeader,
  uploadProfileBg,
} from "../media/upload";
import { countUnreadMessages } from "../messages/messages";
import { getUnreadNotificationCount } from "../notifications/notifications";
import { getSavedPosts } from "../posts/posts";
import {
  deleteStorageConfig,
  getStorageConfigs,
  getStorageOptions,
  saveStorageConfig,
} from "../posts/storage";
import { corsHeaders, json, readJson } from "../shared/http";
import { rateLimit } from "../shared/rate-limit";
import { segment, stringFields, withCookie } from "../shared/router";
import type { RouteHandler } from "../shared/router";

const PROFILE_FIELDS = [
  "name",
  "bio",
  "region",
  "gender",
  "birthday",
  "handle",
] as const;

function storageConnection(body: Record<string, unknown>) {
  return {
    endpoint: String(body.endpoint ?? ""),
    region: String(body.region ?? ""),
    bucket: String(body.bucket ?? ""),
    accessKeyId: String(body.accessKeyId ?? ""),
    secretAccessKey: String(body.secretAccessKey ?? ""),
    pathStyle: Boolean(body.pathStyle),
  };
}

function storageInput(body: Record<string, unknown>) {
  return {
    ...storageConnection(body),
    name: String(body.name ?? ""),
    isDefault: Boolean(body.isDefault),
    enabled: body.enabled !== false,
  };
}

export const meRoutes: RouteHandler = async ({
  request,
  env,
  parts,
  method,
  context,
}) => {
  if (parts[1] !== "me") return null;
  const user = await requireUser(request, env);

  if (parts.length === 3 && parts[2] === "heartbeat" && method === "POST") {
    context.waitUntil(
      Promise.all([
        recordUserPresence(env, user.id),
        touchSessionMeta(env, user.session_id, request),
      ]),
    );
    return json({ ok: true }, request, env);
  }

  if (!["GET", "HEAD"].includes(method)) {
    await rateLimit(env, `security:${user.id}`, 30, 600);
  }

  const currentAccount = async () =>
    json(
      {
        account: await accountFromRow(env, await requireUser(request, env)),
      },
      request,
      env,
    );

  if (parts.length === 3 && parts[2] === "unread" && method === "GET") {
    context.waitUntil(recordUserPresence(env, user.id));
    const [notifications, messages] = await Promise.all([
      getUnreadNotificationCount(env, user.id),
      countUnreadMessages(env, user.id),
    ]);
    return json({ notifications, messages }, request, env);
  }

  if (parts.length === 2 && method === "PATCH") {
    const body = await readJson<Record<string, unknown>>(request);
    return json(
      {
        account: await updateProfile(
          env,
          user.id,
          stringFields(body, PROFILE_FIELDS),
        ),
      },
      request,
      env,
    );
  }

  if (parts.length === 2 && method === "DELETE") {
    await requestAccountDeletion(env, user.id);
    const response = json({ ok: true }, request, env);
    return withCookie(response, clearSessionCookie(request));
  }

  if (parts[2] === "dm-policy" && parts.length === 3 && method === "PATCH") {
    const body = await readJson<{ policy?: unknown }>(request);
    await updateDmPolicy(env, user.id, body.policy);
    return currentAccount();
  }

  if (parts[2] === "privacy" && parts.length === 3 && method === "PATCH") {
    const body = await readJson<{
      followListVisibility?: unknown;
      likesVisibility?: unknown;
      onlineStatusVisibility?: unknown;
      dmReadReceipts?: unknown;
    }>(request);
    await updateListPrivacy(env, user, body);
    return currentAccount();
  }

  if (parts[2] === "pinned-post" && parts.length === 3 && method === "PUT") {
    const body = await readJson<{ postId?: string | null }>(request);
    return json(
      await setPinnedPost(
        env,
        user,
        typeof body.postId === "string" ? body.postId : null,
      ),
      request,
      env,
    );
  }

  if (parts[2] === "cosmetics" && parts.length === 3 && method === "PUT") {
    const body = await readJson<Record<string, unknown>>(request);
    const cosmetics = await updateUserCosmetics(env, user, body);
    const account = await accountFromRow(env, await requireUser(request, env));
    return json({ cosmetics, account }, request, env);
  }

  if (
    parts[2] === "trial" &&
    parts[3] === "start" &&
    parts.length === 4 &&
    method === "POST"
  ) {
    const trial = await startFreeTrial(env, user);
    const account = await accountFromRow(env, await requireUser(request, env));
    return json({ ...trial, account }, request, env);
  }

  if (parts[2] === "analytics" && parts.length === 3 && method === "GET") {
    return json(
      { analytics: await getCreatorAnalytics(env, user) },
      request,
      env,
    );
  }

  if (parts[2] === "redeem" && parts.length === 3 && method === "POST") {
    const body = await readJson<{ code?: unknown }>(request);
    const result = await redeemVerifiedCode(env, user, body.code);
    const account = await accountFromRow(env, await requireUser(request, env));
    return json({ ...result, account }, request, env);
  }

  if (parts[2] === "sessions") {
    if (parts.length === 3 && method === "GET") {
      await touchSessionMeta(env, user.session_id, request);
      return json(
        {
          sessions: await listActiveSessions(env, user.id, user.session_id),
        },
        request,
        env,
      );
    }
    if (parts.length === 3 && method === "DELETE") {
      return json(
        await revokeOtherSessions(env, user.id, user.session_id),
        request,
        env,
      );
    }
    if (parts.length === 4 && method === "DELETE") {
      return json(
        await revokeUserSession(
          env,
          user.id,
          segment(parts, 3),
          user.session_id,
        ),
        request,
        env,
      );
    }
  }

  if (parts[2] === "muted-words") {
    if (parts.length === 3 && method === "GET") {
      return json({ words: await listMutedWords(env, user.id) }, request, env);
    }
    if (parts.length === 3 && method === "POST") {
      const body = await readJson<{ word?: unknown }>(request);
      return json(
        { word: await addMutedWord(env, user.id, body.word) },
        request,
        env,
        { status: 201 },
      );
    }
    if (parts.length === 4 && method === "DELETE") {
      return json(
        await deleteMutedWord(env, user.id, segment(parts, 3)),
        request,
        env,
      );
    }
  }

  if (parts[2] === "export" && parts.length === 3 && method === "GET") {
    const formatParam = new URL(request.url).searchParams.get("format");
    const format = formatParam === "markdown" ? "markdown" : "json";
    const archive = await exportUserArchive(env, user, format);
    return new Response(archive.body, {
      status: 200,
      headers: {
        ...corsHeaders(request, env),
        "Content-Type": archive.contentType,
        "Content-Disposition": `attachment; filename="${archive.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (parts[2] === "email" && parts.length === 3 && method === "PUT") {
    const body = await readJson<{ email?: string; password?: string }>(request);
    return json(
      {
        account: await changeEmail(
          env,
          user.id,
          body.email ?? "",
          body.password ?? "",
        ),
      },
      request,
      env,
    );
  }

  if (parts[2] === "password" && parts.length === 3 && method === "PUT") {
    const body = await readJson<{ current?: string; next?: string }>(request);
    await changePassword(env, user.id, body.current ?? "", body.next ?? "");
    return withCookie(
      json({ ok: true }, request, env),
      await createSession(env, user.id, request),
    );
  }

  if (parts[2] === "saved" && parts.length === 3 && method === "GET") {
    return json({ posts: await getSavedPosts(env, user.id) }, request, env);
  }

  if (
    parts[2] === "avatar" &&
    parts.length === 3 &&
    (method === "PUT" || method === "DELETE")
  ) {
    if (method === "PUT") {
      await uploadAvatar(request, env, user);
    } else {
      await clearAvatar(env, user);
    }
    return currentAccount();
  }

  if (
    parts[2] === "header" &&
    parts.length === 3 &&
    (method === "PUT" || method === "DELETE")
  ) {
    if (method === "PUT") {
      await uploadHeader(request, env, user.id, user.handle);
    } else {
      await clearHeader(env, user);
    }
    return currentAccount();
  }

  if (
    parts[2] === "profile-bg" &&
    parts.length === 3 &&
    (method === "PUT" || method === "DELETE")
  ) {
    if (method === "PUT") {
      await uploadProfileBg(request, env, user);
    } else {
      await clearProfileBg(env, user);
    }
    return currentAccount();
  }

  if (parts[2] === "2fa" && parts.length === 4 && method === "POST") {
    if (parts[3] === "setup") {
      const proof = await readJson<SecurityProof>(request);
      return json(
        await beginTwoFactor(env, user.id, user.session_id, proof),
        request,
        env,
      );
    }
    if (parts[3] === "confirm") {
      const body = await readJson<{ code?: string }>(request);
      return json(
        await confirmTwoFactor(env, user.id, user.session_id, body.code ?? ""),
        request,
        env,
      );
    }
    if (parts[3] === "recovery-codes") {
      const proof = await readJson<SecurityProof>(request);
      return json(
        await replaceRecoveryCodes(env, user.id, proof),
        request,
        env,
      );
    }
  }

  if (parts[2] === "passkeys") {
    if (parts.length === 3 && method === "GET") {
      return json({ passkeys: await listPasskeys(env, user.id) }, request, env);
    }
    if (parts.length === 4 && parts[3] === "options" && method === "POST") {
      return json(
        { options: await beginPasskeyRegistration(request, env, user) },
        request,
        env,
      );
    }
    if (parts.length === 3 && method === "POST") {
      const body = await readJson<{
        id?: unknown;
        rawId?: unknown;
        name?: unknown;
        transports?: unknown;
        response?: {
          clientDataJSON?: unknown;
          attestationObject?: unknown;
          transports?: unknown;
        };
      }>(request);
      return json(
        { passkey: await finishPasskeyRegistration(request, env, user, body) },
        request,
        env,
        { status: 201 },
      );
    }
    if (parts.length === 4) {
      const passkeyId = segment(parts, 3);
      if (method === "PATCH") {
        const body = await readJson<{ name?: unknown }>(request);
        return json(
          { passkey: await renamePasskey(env, user.id, passkeyId, body.name) },
          request,
          env,
        );
      }
      if (method === "DELETE") {
        return json(await deletePasskey(env, user.id, passkeyId), request, env);
      }
    }
  }

  if (parts[2] === "storage") {
    if (parts.length === 3 && method === "GET") {
      const configs = await getStorageConfigs(env, user.id);
      return json(
        {
          configs,
          defaultId: configs.find((config) => config.isDefault)?.id ?? null,
        },
        request,
        env,
      );
    }

    if (parts.length === 3 && method === "POST") {
      const body = await readJson<Record<string, unknown>>(request);
      return json(
        { config: await saveStorageConfig(env, user.id, storageInput(body)) },
        request,
        env,
        { status: 201 },
      );
    }

    if (parts.length === 4 && parts[3] === "options" && method === "GET") {
      return json(
        { options: await getStorageOptions(env, user.id) },
        request,
        env,
      );
    }

    if (parts.length === 4 && parts[3] === "test" && method === "POST") {
      const body = await readJson<Record<string, unknown>>(request);
      return json(
        { message: await testStorageConnection(storageConnection(body)) },
        request,
        env,
      );
    }

    if (parts.length === 4) {
      const configId = segment(parts, 3);
      if (method === "PUT") {
        const body = await readJson<Record<string, unknown>>(request);
        return json(
          {
            config: await saveStorageConfig(env, user.id, {
              id: configId,
              ...storageInput(body),
            }),
          },
          request,
          env,
        );
      }
      if (method === "DELETE") {
        const result = await deleteStorageConfig(env, user.id, configId);
        return json({ ok: true, ...result }, request, env);
      }
    }
  }

  return null;
};
