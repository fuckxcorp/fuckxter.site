import type { PasskeyAuthOptions, PasskeyRegistrationOptions } from "./types";

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): ArrayBuffer {
  const clean = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (clean.length % 4)) % 4;
  const binary = atob(clean + "=".repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function isPasskeySupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

export function defaultPasskeyName(): string {
  if (typeof navigator === "undefined") return "通行密钥";
  const ua = navigator.userAgent || "";
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ||
    navigator.platform ||
    "";
  if (/iPhone/i.test(ua)) return "iPhone · 通行密钥";
  if (
    /iPad/i.test(ua) ||
    (/Mac/i.test(platform) && navigator.maxTouchPoints > 1)
  ) {
    return "iPad · 通行密钥";
  }
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    return "Mac · Touch ID";
  }
  if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    return "Windows Hello";
  }
  if (/Android/i.test(ua)) return "Android · 通行密钥";
  if (/Linux/i.test(platform) || /Linux/i.test(ua)) return "Linux · 通行密钥";
  return "当前设备 · 通行密钥";
}

function friendlyWebAuthnError(
  error: unknown,
  mode: "register" | "auth",
): Error {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "AbortError") {
      return new Error(
        mode === "register"
          ? "已取消通行密钥创建或验证超时。"
          : "已取消通行密钥验证或超时，请重试。",
      );
    }
    if (error.name === "InvalidStateError") {
      return new Error("当前设备的通行密钥已经绑定过了。");
    }
    if (error.name === "SecurityError") {
      return new Error(
        "当前访问地址不支持通行密钥（请使用 HTTPS 或 localhost 访问）。",
      );
    }
    if (error.name === "NotSupportedError") {
      return new Error("当前浏览器或系统暂不支持此通行密钥方式。");
    }
  }
  return error instanceof Error
    ? error
    : new Error(
        mode === "register" ? "绑定通行密钥失败。" : "通行密钥登录失败。",
      );
}

export interface PasskeyRegistrationPayload {
  id: string;
  rawId: string;
  transports: string[];
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports: string[];
  };
}

export async function createPasskeyCredential(
  options: PasskeyRegistrationOptions,
): Promise<PasskeyRegistrationPayload> {
  if (!isPasskeySupported()) {
    throw new Error("当前浏览器暂不支持通行密钥（WebAuthn）。");
  }
  try {
    const publicKey: PublicKeyCredentialCreationOptions = {
      challenge: fromBase64Url(options.challenge),
      rp: options.rp,
      user: {
        id: fromBase64Url(options.user.id),
        name: options.user.name,
        displayName: options.user.displayName,
      },
      pubKeyCredParams: options.pubKeyCredParams,
      timeout: options.timeout,
      attestation: options.attestation,
      authenticatorSelection: options.authenticatorSelection,
      excludeCredentials: options.excludeCredentials.map((item) => ({
        type: "public-key",
        id: fromBase64Url(item.id),
        transports: item.transports as AuthenticatorTransport[] | undefined,
      })),
    };

    const credential = (await navigator.credentials.create({
      publicKey,
    })) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error("未收到设备返回的通行密钥凭证。");
    }
    const response = credential.response as AuthenticatorAttestationResponse;
    const transports =
      typeof response.getTransports === "function"
        ? response.getTransports()
        : [];
    const rawId = toBase64Url(credential.rawId);
    return {
      id: credential.id || rawId,
      rawId,
      transports,
      response: {
        clientDataJSON: toBase64Url(response.clientDataJSON),
        attestationObject: toBase64Url(response.attestationObject),
        transports,
      },
    };
  } catch (error) {
    throw friendlyWebAuthnError(error, "register");
  }
}

export interface PasskeyAssertionPayload {
  id: string;
  rawId: string;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
  };
}

export async function getPasskeyAssertion(
  options: PasskeyAuthOptions,
): Promise<PasskeyAssertionPayload> {
  if (!isPasskeySupported()) {
    throw new Error("当前浏览器暂不支持通行密钥（WebAuthn）。");
  }
  try {
    const publicKey: PublicKeyCredentialRequestOptions = {
      challenge: fromBase64Url(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: options.userVerification,
      ...(options.allowCredentials?.length
        ? {
            allowCredentials: options.allowCredentials.map((item) => ({
              type: "public-key",
              id: fromBase64Url(item.id),
              transports: item.transports as
                AuthenticatorTransport[] | undefined,
            })),
          }
        : {}),
    };

    const credential = (await navigator.credentials.get({
      publicKey,
    })) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error("未选择可用的通行密钥。");
    }
    const response = credential.response as AuthenticatorAssertionResponse;
    const rawId = toBase64Url(credential.rawId);
    return {
      id: credential.id || rawId,
      rawId,
      response: {
        clientDataJSON: toBase64Url(response.clientDataJSON),
        authenticatorData: toBase64Url(response.authenticatorData),
        signature: toBase64Url(response.signature),
      },
    };
  } catch (error) {
    throw friendlyWebAuthnError(error, "auth");
  }
}
