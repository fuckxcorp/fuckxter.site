import { loginOrRegister } from "../accounts/accounts";
import { getVerifiedStoreConfig } from "../accounts/extras";
import {
  beginPasskeyAuthentication,
  finishPasskeyAuthentication,
} from "../accounts/passkey";
import {
  confirmPasswordReset,
  requestPasswordReset,
} from "../accounts/password-reset";
import {
  accountFromRow,
  clearAdminReturnCookie,
  clearImpersonationState,
  clearSessionCookie,
  createSession,
  deleteSession,
  getImpersonationInfo,
  getOptionalUser,
  stopImpersonation,
} from "../accounts/security";
import { json, readJson } from "../shared/http";
import { enqueueJob } from "../shared/jobs";
import { limitLogin } from "../shared/rate-limit";
import { withCookie } from "../shared/router";
import type { RouteHandler } from "../shared/router";

export const authRoutes: RouteHandler = async ({
  request,
  env,
  parts,
  method,
  context,
}) => {
  if (parts[1] !== "auth") return null;

  if (
    parts.length === 3 &&
    parts[2] === "verified-config" &&
    method === "GET"
  ) {
    return json({ config: await getVerifiedStoreConfig(env) }, request, env, {
      headers: {
        "Cache-Control": "public, max-age=120, stale-while-revalidate=600",
      },
    });
  }

  if (
    parts.length === 4 &&
    parts[2] === "password-reset" &&
    method === "POST"
  ) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (parts[3] === "request") {
      const body = await readJson<{ email?: string }>(request);
      return json(
        await requestPasswordReset(env, body.email ?? "", ip),
        request,
        env,
      );
    }
    if (parts[3] === "confirm") {
      const body = await readJson<{
        email?: string;
        code?: string;
        newPassword?: string;
      }>(request);
      return json(
        await confirmPasswordReset(
          env,
          {
            email: body.email ?? "",
            code: body.code ?? "",
            newPassword: body.newPassword ?? "",
          },
          ip,
        ),
        request,
        env,
      );
    }
    return null;
  }

  if (parts.length === 4 && parts[2] === "passkey" && method === "POST") {
    if (parts[3] === "options") {
      const body = await readJson<{ identifier?: string }>(request).catch(
        () => ({ identifier: "" }),
      );
      return json(
        {
          options: await beginPasskeyAuthentication(
            request,
            env,
            body.identifier,
          ),
        },
        request,
        env,
      );
    }
    if (parts[3] === "verify") {
      const body = await readJson<{
        id?: unknown;
        rawId?: unknown;
        response?: {
          clientDataJSON?: unknown;
          authenticatorData?: unknown;
          signature?: unknown;
        };
      }>(request);
      const result = await finishPasskeyAuthentication(request, env, body);
      const response = json(
        { account: result.account, restored: false },
        request,
        env,
      );
      return withCookie(
        response,
        await createSession(env, result.userId, request),
      );
    }
    return null;
  }

  if (
    parts.length === 4 &&
    parts[2] === "impersonate" &&
    parts[3] === "stop" &&
    method === "POST"
  ) {
    const result = await stopImpersonation(request, env);
    const response = json({ account: result.account }, request, env);
    return withCookie(
      withCookie(response, result.sessionCookie),
      result.clearReturnCookie,
    );
  }

  if (parts.length !== 3) return null;

  if (parts[2] === "me" && method === "GET") {
    const user = await getOptionalUser(request, env);
    if (!user) return json({ account: null }, request, env);
    const [account, impersonating] = await Promise.all([
      accountFromRow(env, user),
      getImpersonationInfo(request, env),
    ]);
    return json({ account: { ...account, impersonating } }, request, env);
  }

  if ((parts[2] === "login" || parts[2] === "register") && method === "POST") {
    const body = await readJson<{
      identifier?: string;
      password?: string;
      code?: string;
      recoveryCode?: string;
    }>(request);
    await limitLogin(env, request, body.identifier ?? "");
    const result = await loginOrRegister(
      env,
      body.identifier ?? "",
      body.password ?? "",
      body.code,
      body.recoveryCode,
      request.headers.get("CF-Connecting-IP") || "unknown",
    );
    const response = json(
      { account: result.account, restored: Boolean(result.restored) },
      request,
      env,
    );
    if (result.created) {
      context.waitUntil(
        enqueueJob(env, {
          type: "notification.welcome",
          userId: result.userId,
        }),
      );
    }
    return withCookie(
      response,
      await createSession(env, result.userId, request),
    );
  }

  if (parts[2] === "logout" && method === "POST") {
    await Promise.all([
      deleteSession(request, env),
      clearImpersonationState(request, env),
    ]);
    const response = json({ ok: true }, request, env);
    return withCookie(
      withCookie(response, clearSessionCookie(request)),
      clearAdminReturnCookie(request),
    );
  }

  return null;
};
