import { hasVerifiedPerks } from "../accounts/extras";
import { getOptionalUser, requireUser } from "../accounts/security";
import {
  MAX_FREE_UPLOAD_BYTES,
  MAX_VERIFIED_UPLOAD_BYTES,
} from "../../shared/rich-text";
import {
  displayImage,
  displayWidth,
  expectedMediaEtag,
  finalizeMediaUpload,
  getAvatar,
  getHeader,
  getMediaAccess,
  getProfileBg,
  isVideoContentType,
  parseByteRange,
  presignMediaUpload,
  readMedia,
  uploadMedia,
} from "../media";
import { corsHeaders, json, readJson } from "../shared/http";
import type { Env } from "../shared/platform";
import { limitUpload } from "../shared/rate-limit";
import { segment, stringFields } from "../shared/router";
import type { RouteHandler } from "../shared/router";

type ImageCache = "public" | "private" | "profile";

interface Image {
  body: ReadableStream | ArrayBuffer;
  contentType: string;
  size: number;
  etag: string;
  range?: { start: number; end: number; total: number };
}

function imageHeaders(
  request: Request,
  env: Env,
  etag: string,
  cache: ImageCache,
): Headers {
  const headers = corsHeaders(request, env);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  headers.set("ETag", `"${etag}"`);
  if (cache === "public") {
    headers.set(
      "Cache-Control",
      "public, max-age=86400, stale-while-revalidate=604800",
    );
    headers.set(
      "CDN-Cache-Control",
      "public, max-age=3600, stale-while-revalidate=86400",
    );
  } else if (cache === "private") {
    headers.set("Cache-Control", "private, no-cache");
    headers.set("CDN-Cache-Control", "no-store");
    headers.append("Vary", "Cookie");
  } else {
    headers.set(
      "Cache-Control",
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    headers.set(
      "CDN-Cache-Control",
      "public, max-age=600, stale-while-revalidate=3600",
    );
  }
  return headers;
}

export function etagMatches(request: Request, etag: string): boolean {
  const header = request.headers.get("If-None-Match");
  if (!header) return false;
  return header
    .split(",")
    .map((value) => value.trim().replace(/^W\//, "").replace(/^"|"$/g, ""))
    .some((value) => value === "*" || value === etag);
}

function notModified(
  request: Request,
  env: Env,
  etag: string,
  cache: ImageCache,
): Response {
  return new Response(null, {
    status: 304,
    headers: imageHeaders(request, env, etag, cache),
  });
}

async function imageResponse(
  request: Request,
  env: Env,
  image: Image,
  cache: ImageCache,
): Promise<Response> {
  if (etagMatches(request, image.etag)) {
    if (!(image.body instanceof ArrayBuffer)) await image.body.cancel();
    return notModified(request, env, image.etag, cache);
  }
  const headers = imageHeaders(request, env, image.etag, cache);
  headers.set("Content-Type", image.contentType);
  headers.set("Content-Length", String(image.size));
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Disposition", "inline");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  const status = image.range ? 206 : 200;
  if (image.range) {
    headers.set(
      "Content-Range",
      `bytes ${image.range.start}-${image.range.end}/${image.range.total}`,
    );
  }
  if (request.method === "HEAD") {
    if (!(image.body instanceof ArrayBuffer)) await image.body.cancel();
    return new Response(null, { status, headers });
  }
  return new Response(image.body, { status, headers });
}

const UPLOAD_FIELDS = ["storageConfigId", "fileName", "contentType"] as const;
const FINALIZE_FIELDS = [
  "objectKey",
  "originalName",
  "contentType",
  "storageConfigId",
] as const;

export const mediaRoutes: RouteHandler = async ({
  request,
  env,
  url,
  parts,
  method,
}) => {
  if (parts[1] === "media") {
    if (parts.length === 3 && parts[2] === "uploads" && method === "POST") {
      const user = await requireUser(request, env);
      await limitUpload(env, request, user);
      const body = await readJson<Record<string, unknown>>(request);
      return json(
        {
          upload: await presignMediaUpload(
            env,
            user.id,
            stringFields(body, UPLOAD_FIELDS),
          ),
        },
        request,
        env,
        { status: 201 },
      );
    }

    if (parts.length === 3 && parts[2] === "finalize" && method === "POST") {
      const user = await requireUser(request, env);
      const body = await readJson<Record<string, unknown>>(request);
      const fields = stringFields(body, FINALIZE_FIELDS);
      const maxBytes = hasVerifiedPerks(user)
        ? MAX_VERIFIED_UPLOAD_BYTES
        : MAX_FREE_UPLOAD_BYTES;
      return json(
        {
          media: await finalizeMediaUpload(
            env,
            user.id,
            {
              ...fields,
              storageConfigId: fields.storageConfigId ?? null,
            },
            maxBytes,
          ),
        },
        request,
        env,
        { status: 201 },
      );
    }

    if (parts.length === 2 && method === "POST") {
      const user = await requireUser(request, env);
      await limitUpload(env, request, user);
      const maxBytes = hasVerifiedPerks(user)
        ? MAX_VERIFIED_UPLOAD_BYTES
        : MAX_FREE_UPLOAD_BYTES;
      return json(
        { media: await uploadMedia(request, env, user.id, maxBytes) },
        request,
        env,
        { status: 201 },
      );
    }

    if (parts.length === 3 && (method === "GET" || method === "HEAD")) {
      const viewer = await getOptionalUser(request, env);
      const width = displayWidth(url);
      const preview =
        width === null && url.searchParams.get("preview") === "640";
      const { row, isPublic } = await getMediaAccess(
        env,
        segment(parts, 2),
        viewer?.id ?? null,
      );
      const cache: ImageCache = isPublic ? "public" : "private";
      const rangeHeader = request.headers.get("Range");
      const isVideo = isVideoContentType(row.content_type);
      const effectiveWidth = isVideo ? null : width;
      const effectivePreview = isVideo ? false : preview;
      const expected = expectedMediaEtag(
        env,
        row,
        effectiveWidth,
        effectivePreview,
      );
      if (!rangeHeader && expected && etagMatches(request, expected)) {
        return notModified(request, env, expected, cache);
      }
      let byteRange: { start: number; end: number } | undefined;
      if (rangeHeader && effectiveWidth === null && !effectivePreview) {
        const parsed = parseByteRange(rangeHeader, Number(row.byte_size));
        if (parsed === "invalid") {
          const headers = imageHeaders(request, env, row.sha256, cache);
          headers.set("Accept-Ranges", "bytes");
          headers.set("Content-Range", `bytes */${Number(row.byte_size)}`);
          return new Response(null, { status: 416, headers });
        }
        if (parsed) byteRange = parsed;
      }
      const media = await displayImage(
        env,
        await readMedia(env, row, effectivePreview, byteRange),
        effectiveWidth,
      );
      return imageResponse(request, env, media, cache);
    }

    return null;
  }

  if (
    (parts[1] === "avatars" ||
      parts[1] === "headers" ||
      parts[1] === "backgrounds") &&
    parts.length === 3 &&
    (method === "GET" || method === "HEAD")
  ) {
    const handle = segment(parts, 2);
    const width = displayWidth(url);
    const source =
      parts[1] === "avatars"
        ? await getAvatar(env, handle)
        : parts[1] === "headers"
          ? await getHeader(env, handle)
          : await getProfileBg(env, handle);
    // 头像与全屏背景若本身为 GIF / APNG / 动态 WebP / 动态 AVIF，直接原样输出以完整保留每一帧动画
    const preserveAnimated =
      (parts[1] === "backgrounds" || parts[1] === "avatars") &&
      (source.contentType === "image/gif" ||
        source.contentType === "image/png" ||
        source.contentType === "image/webp" ||
        source.contentType === "image/avif");
    const body = preserveAnimated
      ? source
      : await displayImage(env, source, width);
    return imageResponse(request, env, body, "profile");
  }

  return null;
};
