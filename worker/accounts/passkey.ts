import type {
  Account,
  PasskeyAuthOptions,
  PasskeyItem,
  PasskeyRegistrationOptions,
} from "../../shared/contracts";
import { randomID } from "../shared/crypto";
import { HttpError } from "../shared/http";
import type { Env, SessionUserRow, UserRow } from "../shared/platform";
import { accountFromRow } from "./security";

const CHALLENGE_TTL_SECONDS = 300;
const MAX_PASSKEYS_PER_USER = 10;
const VALID_TRANSPORTS = new Set([
  "internal",
  "hybrid",
  "usb",
  "nfc",
  "ble",
  "smart-card",
]);

interface PasskeyRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key_spki: string;
  algorithm: number;
  name: string;
  transports_json: string;
  sign_count: number;
  created_at: string;
  last_used_at: string | null;
}

interface StoredChallenge {
  userId?: string;
  rpId: string;
  origin: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array {
  const clean = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) {
    throw new HttpError(400, "INVALID_WEBAUTHN_DATA", "通行密钥数据格式无效。");
  }
  const padLen = (4 - (clean.length % 4)) % 4;
  const binary = atob(clean + "=".repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(data));
  return new Uint8Array(digest);
}

function resolveRpContext(request: Request): { rpId: string; origin: string } {
  const originHeader = request.headers.get("Origin")?.trim();
  let originUrl: URL;
  try {
    originUrl = new URL(originHeader || request.url);
  } catch {
    originUrl = new URL(request.url);
  }
  const host = originUrl.hostname.toLowerCase();
  const rpId =
    host === "fuckxter.site" || host.endsWith(".fuckxter.site")
      ? "fuckxter.site"
      : host;
  return { rpId, origin: originUrl.origin };
}

function sanitizePasskeyName(raw: unknown): string {
  const clean = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return clean || "通行密钥";
}

function sanitizeTransports(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && VALID_TRANSPORTS.has(item)) {
      unique.add(item);
    }
  }
  return [...unique];
}

function parseTransports(raw: string): string[] {
  try {
    return sanitizeTransports(JSON.parse(raw));
  } catch {
    return [];
  }
}

function mapPasskeyRow(row: PasskeyRow): PasskeyItem {
  return {
    id: row.id,
    name: row.name,
    transports: parseTransports(row.transports_json),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
  };
}

// ── 轻量级 RFC 8949 CBOR 解码器（覆盖 WebAuthn attestationObject 与 COSE 公钥） ──

function decodeCborAt(
  data: Uint8Array,
  start: number,
): { value: unknown; offset: number } {
  if (start >= data.length) {
    throw new HttpError(400, "INVALID_CBOR", "通行密钥凭证数据不完整。");
  }
  const initial = data[start];
  const major = initial >> 5;
  const additional = initial & 0x1f;
  let offset = start + 1;

  const readUint = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) {
      if (offset + 1 > data.length) {
        throw new HttpError(400, "INVALID_CBOR", "通行密钥凭证数据截断。");
      }
      const v = data[offset];
      offset += 1;
      return v;
    }
    if (info === 25) {
      if (offset + 2 > data.length) {
        throw new HttpError(400, "INVALID_CBOR", "通行密钥凭证数据截断。");
      }
      const v = (data[offset] << 8) | data[offset + 1];
      offset += 2;
      return v;
    }
    if (info === 26) {
      if (offset + 4 > data.length) {
        throw new HttpError(400, "INVALID_CBOR", "通行密钥凭证数据截断。");
      }
      const view = new DataView(data.buffer, data.byteOffset + offset, 4);
      const v = view.getUint32(0, false);
      offset += 4;
      return v;
    }
    if (info === 27) {
      if (offset + 8 > data.length) {
        throw new HttpError(400, "INVALID_CBOR", "通行密钥凭证数据截断。");
      }
      const view = new DataView(data.buffer, data.byteOffset + offset, 8);
      const hi = view.getUint32(0, false);
      const lo = view.getUint32(4, false);
      offset += 8;
      return hi * 2 ** 32 + lo;
    }
    throw new HttpError(400, "INVALID_CBOR", "不支持的 CBOR 编码格式。");
  };

  if (major === 0) {
    return { value: readUint(additional), offset };
  }
  if (major === 1) {
    return { value: -1 - readUint(additional), offset };
  }
  if (major === 2) {
    const len = readUint(additional);
    if (offset + len > data.length) {
      throw new HttpError(400, "INVALID_CBOR", "通行密钥字节段越界。");
    }
    const bytes = data.slice(offset, offset + len);
    return { value: bytes, offset: offset + len };
  }
  if (major === 3) {
    const len = readUint(additional);
    if (offset + len > data.length) {
      throw new HttpError(400, "INVALID_CBOR", "通行密钥文本段越界。");
    }
    const text = new TextDecoder().decode(data.subarray(offset, offset + len));
    return { value: text, offset: offset + len };
  }
  if (major === 4) {
    const len = readUint(additional);
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const next = decodeCborAt(data, offset);
      arr.push(next.value);
      offset = next.offset;
    }
    return { value: arr, offset };
  }
  if (major === 5) {
    const len = readUint(additional);
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < len; i++) {
      const k = decodeCborAt(data, offset);
      const v = decodeCborAt(data, k.offset);
      map.set(k.value, v.value);
      offset = v.offset;
    }
    return { value: map, offset };
  }
  if (major === 6) {
    readUint(additional);
    return decodeCborAt(data, offset);
  }
  if (major === 7) {
    if (additional === 20) return { value: false, offset };
    if (additional === 21) return { value: true, offset };
    if (additional === 22) return { value: null, offset };
    if (additional === 23) return { value: undefined, offset };
    if (additional === 25) return { value: 0, offset: offset + 2 };
    if (additional === 26) return { value: 0, offset: offset + 4 };
    if (additional === 27) return { value: 0, offset: offset + 8 };
  }
  throw new HttpError(400, "INVALID_CBOR", "无法解析通行密钥 CBOR 结构。");
}

// ── ASN.1 DER 与 COSE 公钥转换 ──

function encodeDerLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Uint8Array): Uint8Array {
  return concatBytes(
    new Uint8Array([tag]),
    encodeDerLength(content.length),
    content,
  );
}

function derInteger(raw: Uint8Array): Uint8Array {
  let start = 0;
  while (start < raw.length - 1 && raw[start] === 0) start += 1;
  const trimmed = raw.subarray(start);
  const content =
    trimmed[0] & 0x80 ? concatBytes(new Uint8Array([0x00]), trimmed) : trimmed;
  return derTag(0x02, content);
}

const EC_P256_SPKI_PREFIX = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
]);

const RSA_ALGO_ID = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
]);

function coseKeyToSpki(coseMap: Map<unknown, unknown>): {
  algorithm: number;
  spki: Uint8Array;
} {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  // ES256 (ECDSA with P-256 & SHA-256)
  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (
      crv !== 1 ||
      !(x instanceof Uint8Array) ||
      !(y instanceof Uint8Array) ||
      x.length !== 32 ||
      y.length !== 32
    ) {
      throw new HttpError(
        400,
        "UNSUPPORTED_PASSKEY_KEY",
        "通行密钥 EC2 公钥参数无效。",
      );
    }
    const spki = concatBytes(EC_P256_SPKI_PREFIX, new Uint8Array([0x04]), x, y);
    return { algorithm: -7, spki };
  }

  // RS256 (RSASSA-PKCS1-v1_5 with SHA-256)
  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) {
      throw new HttpError(
        400,
        "UNSUPPORTED_PASSKEY_KEY",
        "通行密钥 RSA 公钥参数无效。",
      );
    }
    const rsaPubKey = derTag(0x30, concatBytes(derInteger(n), derInteger(e)));
    const bitString = derTag(
      0x03,
      concatBytes(new Uint8Array([0x00]), rsaPubKey),
    );
    const spki = derTag(0x30, concatBytes(RSA_ALGO_ID, bitString));
    return { algorithm: -257, spki };
  }

  throw new HttpError(
    400,
    "UNSUPPORTED_PASSKEY_ALG",
    "暂不支持该通行密钥加密算法（仅支持 ES256 与 RS256）。",
  );
}

async function importPasskeyPublicKey(
  spki: Uint8Array,
  algorithm: number,
): Promise<CryptoKey> {
  if (algorithm === -7) {
    return crypto.subtle.importKey(
      "spki",
      toArrayBuffer(spki),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
  }
  if (algorithm === -257) {
    return crypto.subtle.importKey(
      "spki",
      toArrayBuffer(spki),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  }
  throw new HttpError(400, "UNSUPPORTED_PASSKEY_ALG", "不支持的通行密钥算法。");
}

function derEcdsaToP1363(der: Uint8Array): Uint8Array {
  let offset = 0;
  if (der.length < 8 || der[offset++] !== 0x30) {
    throw new HttpError(401, "INVALID_SIGNATURE", "通行密钥签名格式无效。");
  }
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const count = seqLen & 0x7f;
    seqLen = 0;
    for (let i = 0; i < count; i++) {
      seqLen = (seqLen << 8) | der[offset++];
    }
  }
  const readCoord = (): Uint8Array => {
    if (der[offset++] !== 0x02) {
      throw new HttpError(401, "INVALID_SIGNATURE", "通行密钥签名坐标无效。");
    }
    const len = der[offset++];
    if (offset + len > der.length) {
      throw new HttpError(401, "INVALID_SIGNATURE", "通行密钥签名长度异常。");
    }
    let slice = der.subarray(offset, offset + len);
    offset += len;
    while (slice.length > 32 && slice[0] === 0x00) {
      slice = slice.subarray(1);
    }
    if (slice.length > 32) {
      throw new HttpError(401, "INVALID_SIGNATURE", "通行密钥签名长度超限。");
    }
    const out = new Uint8Array(32);
    out.set(slice, 32 - slice.length);
    return out;
  };
  return concatBytes(readCoord(), readCoord());
}

function parseClientData(
  clientDataBytes: Uint8Array,
  expectedType: "webauthn.create" | "webauthn.get",
): { challenge: string; origin: string } {
  let parsed: { type?: unknown; challenge?: unknown; origin?: unknown };
  try {
    parsed = JSON.parse(new TextDecoder().decode(clientDataBytes)) as {
      type?: unknown;
      challenge?: unknown;
      origin?: unknown;
    };
  } catch {
    throw new HttpError(400, "INVALID_CLIENT_DATA", "通行密钥客户端数据损坏。");
  }
  if (
    parsed.type !== expectedType ||
    typeof parsed.challenge !== "string" ||
    typeof parsed.origin !== "string"
  ) {
    throw new HttpError(400, "INVALID_CLIENT_DATA", "通行密钥客户端校验失败。");
  }
  return { challenge: parsed.challenge, origin: parsed.origin };
}

async function verifyAuthDataBase(
  authData: Uint8Array,
  rpId: string,
): Promise<{ flags: number; signCount: number }> {
  if (authData.length < 37) {
    throw new HttpError(400, "INVALID_AUTH_DATA", "认证器数据长度无效。");
  }
  const rpIdHash = authData.subarray(0, 32);
  const expectedHash = await sha256Bytes(new TextEncoder().encode(rpId));
  if (!constantTimeEqual(rpIdHash, expectedHash)) {
    throw new HttpError(400, "RP_ID_MISMATCH", "通行密钥域名不匹配。");
  }
  const flags = authData[32];
  if ((flags & 0x01) === 0) {
    throw new HttpError(400, "USER_NOT_PRESENT", "未检测到用户确认操作。");
  }
  const view = new DataView(authData.buffer, authData.byteOffset + 33, 4);
  const signCount = view.getUint32(0, false);
  return { flags, signCount };
}

// ── 业务接口 ──

export async function listPasskeys(
  env: Env,
  userId: string,
): Promise<PasskeyItem[]> {
  const result = await env.DB.prepare(
    `SELECT id, user_id, credential_id, public_key_spki, algorithm, name,
            transports_json, sign_count, created_at, last_used_at
     FROM passkeys
     WHERE user_id = ?
     ORDER BY created_at DESC`,
  )
    .bind(userId)
    .all<PasskeyRow>();
  return (result.results ?? []).map(mapPasskeyRow);
}

export async function beginPasskeyRegistration(
  request: Request,
  env: Env,
  user: SessionUserRow,
): Promise<PasskeyRegistrationOptions> {
  const existing = await env.DB.prepare(
    "SELECT credential_id, transports_json FROM passkeys WHERE user_id = ?",
  )
    .bind(user.id)
    .all<{ credential_id: string; transports_json: string }>();

  const rows = existing.results ?? [];
  if (rows.length >= MAX_PASSKEYS_PER_USER) {
    throw new HttpError(
      400,
      "PASSKEY_LIMIT_REACHED",
      `每个账号最多可绑定 ${MAX_PASSKEYS_PER_USER} 个通行密钥，请先移除不需要的设备。`,
    );
  }

  const { rpId, origin } = resolveRpContext(request);
  const challengeBytes = new Uint8Array(32);
  crypto.getRandomValues(challengeBytes);
  const challenge = toBase64Url(challengeBytes);

  await env.KV.put(
    `passkey:reg:${challenge}`,
    JSON.stringify({ userId: user.id, rpId, origin } satisfies StoredChallenge),
    { expirationTtl: CHALLENGE_TTL_SECONDS },
  );

  return {
    challenge,
    rp: { name: "FXTeR", id: rpId },
    user: {
      id: toBase64Url(new TextEncoder().encode(user.id)),
      name: user.email || user.handle,
      displayName: user.name || user.handle,
    },
    pubKeyCredParams: [
      { type: "public-key", alg: -7 },
      { type: "public-key", alg: -257 },
    ],
    timeout: 60_000,
    attestation: "none",
    authenticatorSelection: {
      residentKey: "preferred",
      requireResidentKey: false,
      userVerification: "preferred",
    },
    excludeCredentials: rows.map((row) => ({
      type: "public-key",
      id: row.credential_id,
      transports: parseTransports(row.transports_json),
    })),
  };
}

export async function finishPasskeyRegistration(
  request: Request,
  env: Env,
  user: SessionUserRow,
  body: {
    id?: unknown;
    rawId?: unknown;
    name?: unknown;
    transports?: unknown;
    response?: {
      clientDataJSON?: unknown;
      attestationObject?: unknown;
      transports?: unknown;
    };
  },
): Promise<PasskeyItem> {
  const clientDataB64 = String(body.response?.clientDataJSON ?? "");
  const attestationB64 = String(body.response?.attestationObject ?? "");
  if (!clientDataB64 || !attestationB64) {
    throw new HttpError(400, "INVALID_WEBAUTHN_DATA", "缺少通行密钥注册凭证。");
  }

  const clientDataBytes = fromBase64Url(clientDataB64);
  const clientData = parseClientData(clientDataBytes, "webauthn.create");

  const key = `passkey:reg:${clientData.challenge}`;
  const storedRaw = await env.KV.get(key);
  if (!storedRaw) {
    throw new HttpError(
      400,
      "CHALLENGE_EXPIRED",
      "通行密钥验证已过期，请重新发起绑定。",
    );
  }
  await env.KV.delete(key);

  const stored = JSON.parse(storedRaw) as StoredChallenge;
  const currentCtx = resolveRpContext(request);
  if (
    stored.userId !== user.id ||
    clientData.origin !== stored.origin ||
    currentCtx.rpId !== stored.rpId
  ) {
    throw new HttpError(400, "ORIGIN_MISMATCH", "通行密钥来源校验失败。");
  }

  const attestationBytes = fromBase64Url(attestationB64);
  const decoded = decodeCborAt(attestationBytes, 0).value;
  if (!(decoded instanceof Map)) {
    throw new HttpError(400, "INVALID_ATTESTATION", "无法解析认证器声明对象。");
  }
  const authData = decoded.get("authData");
  if (!(authData instanceof Uint8Array)) {
    throw new HttpError(400, "INVALID_ATTESTATION", "认证器数据缺失。");
  }

  const { flags, signCount } = await verifyAuthDataBase(authData, stored.rpId);
  if ((flags & 0x40) === 0) {
    throw new HttpError(
      400,
      "MISSING_ATTESTED_CREDENTIAL",
      "认证器未返回凭证公钥。",
    );
  }
  if (authData.length < 55) {
    throw new HttpError(400, "INVALID_AUTH_DATA", "凭证数据长度不足。");
  }

  const credIdLen = (authData[53] << 8) | authData[54];
  const credStart = 55;
  const credEnd = credStart + credIdLen;
  if (credIdLen === 0 || credEnd >= authData.length) {
    throw new HttpError(400, "INVALID_CREDENTIAL_ID", "通行密钥凭证 ID 无效。");
  }
  const credentialId = toBase64Url(authData.subarray(credStart, credEnd));
  const coseParsed = decodeCborAt(authData, credEnd).value;
  if (!(coseParsed instanceof Map)) {
    throw new HttpError(400, "INVALID_PUBLIC_KEY", "无法解析通行密钥公钥。");
  }

  const { algorithm, spki } = coseKeyToSpki(coseParsed);
  await importPasskeyPublicKey(spki, algorithm);

  const existing = await env.DB.prepare(
    "SELECT id FROM passkeys WHERE credential_id = ?",
  )
    .bind(credentialId)
    .first<{ id: string }>();
  if (existing) {
    throw new HttpError(
      409,
      "PASSKEY_ALREADY_REGISTERED",
      "该设备通行密钥已经绑定过了。",
    );
  }

  const id = randomID();
  const name = sanitizePasskeyName(body.name);
  const transports = sanitizeTransports(
    body.transports ?? body.response?.transports,
  );
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO passkeys
       (id, user_id, credential_id, public_key_spki, algorithm, name, transports_json, sign_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      user.id,
      credentialId,
      toBase64Url(spki),
      algorithm,
      name,
      JSON.stringify(transports),
      signCount,
      now,
    )
    .run();

  return {
    id,
    name,
    transports,
    createdAt: now,
    lastUsedAt: null,
  };
}

export async function renamePasskey(
  env: Env,
  userId: string,
  passkeyId: string,
  nameRaw: unknown,
): Promise<PasskeyItem> {
  const existing = await env.DB.prepare(
    `SELECT id, user_id, credential_id, public_key_spki, algorithm, name,
            transports_json, sign_count, created_at, last_used_at
     FROM passkeys
     WHERE id = ? AND user_id = ?`,
  )
    .bind(passkeyId, userId)
    .first<PasskeyRow>();
  if (!existing) {
    throw new HttpError(404, "PASSKEY_NOT_FOUND", "通行密钥不存在。");
  }
  const name = sanitizePasskeyName(nameRaw);
  await env.DB.prepare(
    "UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?",
  )
    .bind(name, passkeyId, userId)
    .run();
  return mapPasskeyRow({ ...existing, name });
}

export async function deletePasskey(
  env: Env,
  userId: string,
  passkeyId: string,
): Promise<{ ok: true }> {
  const existing = await env.DB.prepare(
    "SELECT id FROM passkeys WHERE id = ? AND user_id = ?",
  )
    .bind(passkeyId, userId)
    .first<{ id: string }>();
  if (!existing) {
    throw new HttpError(404, "PASSKEY_NOT_FOUND", "通行密钥不存在。");
  }
  await env.DB.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?")
    .bind(passkeyId, userId)
    .run();
  return { ok: true };
}

export async function beginPasskeyAuthentication(
  request: Request,
  env: Env,
  identifier?: string,
): Promise<PasskeyAuthOptions> {
  const { rpId, origin } = resolveRpContext(request);
  const challengeBytes = new Uint8Array(32);
  crypto.getRandomValues(challengeBytes);
  const challenge = toBase64Url(challengeBytes);

  await env.KV.put(
    `passkey:auth:${challenge}`,
    JSON.stringify({ rpId, origin } satisfies StoredChallenge),
    { expirationTtl: CHALLENGE_TTL_SECONDS },
  );

  let allowCredentials: Array<{
    type: "public-key";
    id: string;
    transports?: string[];
  }> = [];

  const cleanEmail = identifier?.trim().toLowerCase() ?? "";
  if (cleanEmail) {
    const rows = await env.DB.prepare(
      `SELECT p.credential_id, p.transports_json
       FROM passkeys p
       JOIN users u ON u.id = p.user_id
       WHERE lower(u.email) = ? AND u.deleted_at IS NULL AND u.suspended_at IS NULL`,
    )
      .bind(cleanEmail)
      .all<{ credential_id: string; transports_json: string }>();
    allowCredentials = (rows.results ?? []).map((row) => ({
      type: "public-key",
      id: row.credential_id,
      transports: parseTransports(row.transports_json),
    }));
  }

  return {
    challenge,
    rpId,
    timeout: 60_000,
    userVerification: "preferred",
    ...(allowCredentials.length > 0 ? { allowCredentials } : {}),
  };
}

export async function finishPasskeyAuthentication(
  request: Request,
  env: Env,
  body: {
    id?: unknown;
    rawId?: unknown;
    response?: {
      clientDataJSON?: unknown;
      authenticatorData?: unknown;
      signature?: unknown;
    };
  },
): Promise<{ userId: string; account: Account }> {
  const credentialId = String(body.rawId || body.id || "").trim();
  const clientDataB64 = String(body.response?.clientDataJSON ?? "");
  const authDataB64 = String(body.response?.authenticatorData ?? "");
  const signatureB64 = String(body.response?.signature ?? "");

  if (!credentialId || !clientDataB64 || !authDataB64 || !signatureB64) {
    throw new HttpError(
      400,
      "INVALID_WEBAUTHN_DATA",
      "通行密钥登录凭证不完整。",
    );
  }

  const clientDataBytes = fromBase64Url(clientDataB64);
  const clientData = parseClientData(clientDataBytes, "webauthn.get");

  const key = `passkey:auth:${clientData.challenge}`;
  const storedRaw = await env.KV.get(key);
  if (!storedRaw) {
    throw new HttpError(
      400,
      "CHALLENGE_EXPIRED",
      "通行密钥登录挑战已过期，请重试。",
    );
  }
  await env.KV.delete(key);

  const stored = JSON.parse(storedRaw) as StoredChallenge;
  const currentCtx = resolveRpContext(request);
  if (clientData.origin !== stored.origin || currentCtx.rpId !== stored.rpId) {
    throw new HttpError(400, "ORIGIN_MISMATCH", "通行密钥来源校验失败。");
  }

  const passkey = await env.DB.prepare(
    `SELECT id, user_id, credential_id, public_key_spki, algorithm, name,
            transports_json, sign_count, created_at, last_used_at
     FROM passkeys
     WHERE credential_id = ?`,
  )
    .bind(credentialId)
    .first<PasskeyRow>();

  if (!passkey) {
    throw new HttpError(
      401,
      "PASSKEY_NOT_FOUND",
      "未找到匹配的通行密钥，请确认该设备已在账号安全设置中绑定。",
    );
  }

  const authDataBytes = fromBase64Url(authDataB64);
  const { signCount } = await verifyAuthDataBase(authDataBytes, stored.rpId);

  const clientDataHash = await sha256Bytes(clientDataBytes);
  const signedData = concatBytes(authDataBytes, clientDataHash);
  const rawSignature = fromBase64Url(signatureB64);
  const spki = fromBase64Url(passkey.public_key_spki);
  const publicKey = await importPasskeyPublicKey(spki, passkey.algorithm);

  let valid = false;
  if (passkey.algorithm === -7) {
    const p1363Sig = derEcdsaToP1363(rawSignature);
    valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      toArrayBuffer(p1363Sig),
      toArrayBuffer(signedData),
    );
  } else if (passkey.algorithm === -257) {
    valid = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      publicKey,
      toArrayBuffer(rawSignature),
      toArrayBuffer(signedData),
    );
  }

  if (!valid) {
    throw new HttpError(401, "INVALID_SIGNATURE", "通行密钥签名校验失败。");
  }

  if (
    passkey.sign_count > 0 &&
    signCount > 0 &&
    signCount <= passkey.sign_count
  ) {
    throw new HttpError(
      401,
      "PASSKEY_CLONED",
      "检测到异常的通行密钥签名计数，已拒绝本次登录。",
    );
  }

  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(passkey.user_id)
    .first<UserRow>();

  if (!user || user.deleted_at) {
    throw new HttpError(401, "ACCOUNT_UNAVAILABLE", "关联账号不可用。");
  }
  if (user.suspended_at) {
    throw new HttpError(
      403,
      "ACCOUNT_SUSPENDED",
      "该账号已被管理员停用，如有疑问请联系站点管理员。",
    );
  }

  const now = new Date().toISOString();
  const nextSignCount = Math.max(passkey.sign_count, signCount);
  await env.DB.prepare(
    "UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?",
  )
    .bind(nextSignCount, now, passkey.id)
    .run();

  const account = await accountFromRow(env, user);
  return { userId: user.id, account };
}
