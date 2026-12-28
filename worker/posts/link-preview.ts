import type { LinkPreview } from "../../shared/contracts";
import { sha256 } from "../shared/crypto";
import type { Env } from "../shared/platform";

const CACHE_TTL_SECONDS = 60 * 60 * 24;
const MAX_HTML_BYTES = 65_536;

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === "localhost" ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".localhost")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function extractMeta(html: string, names: string[]): string {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const r1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      "i",
    );
    const m1 = r1.exec(html);
    if (m1?.[1]) return decodeHtmlEntities(m1[1].trim());
    const r2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
      "i",
    );
    const m2 = r2.exec(html);
    if (m2?.[1]) return decodeHtmlEntities(m2[1].trim());
  }
  return "";
}

function extractTitle(html: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m?.[1] ? decodeHtmlEntities(m[1].replace(/\s+/g, " ").trim()) : "";
}

export async function fetchLinkPreview(
  env: Env,
  rawUrl: string,
): Promise<LinkPreview | null> {
  let target: URL;
  try {
    target = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") return null;
  if (isPrivateHost(target.hostname)) return null;

  const cacheKey = `og:${await sha256(target.href)}`;
  const cached = await env.KV.get(cacheKey);
  if (cached) {
    if (cached === "null") return null;
    try {
      return JSON.parse(cached) as LinkPreview;
    } catch {}
  }

  try {
    const response = await fetch(target.href, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": "FXTeR-LinkPreview/1.0 (+https://fuckxter.site)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      await env.KV.put(cacheKey, "null", { expirationTtl: 1800 });
      return null;
    }
    const contentType = (
      response.headers.get("Content-Type") ?? ""
    ).toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("xhtml")) {
      await env.KV.put(cacheKey, "null", { expirationTtl: 1800 });
      return null;
    }

    const reader = response.body?.getReader();
    let html = "";
    if (reader) {
      const decoder = new TextDecoder();
      let received = 0;
      while (received < MAX_HTML_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        received += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (html.includes("</head>")) break;
      }
      try {
        await reader.cancel();
      } catch {}
    }

    const title = (
      extractMeta(html, ["og:title", "twitter:title"]) || extractTitle(html)
    ).slice(0, 140);
    const description = extractMeta(html, [
      "og:description",
      "twitter:description",
      "description",
    ]).slice(0, 220);
    const siteName = (
      extractMeta(html, ["og:site_name"]) ||
      target.hostname.replace(/^www\./, "")
    ).slice(0, 60);
    let image: string | null =
      extractMeta(html, ["og:image", "twitter:image"]) || null;
    if (image) {
      try {
        const resolved = new URL(image, target.href);
        image =
          resolved.protocol === "https:" || resolved.protocol === "http:"
            ? resolved.href
            : null;
      } catch {
        image = null;
      }
    }

    if (!title && !description) {
      await env.KV.put(cacheKey, "null", { expirationTtl: 1800 });
      return null;
    }

    const preview: LinkPreview = {
      url: target.href,
      title: title || siteName,
      description,
      image,
      siteName,
    };
    await env.KV.put(cacheKey, JSON.stringify(preview), {
      expirationTtl: CACHE_TTL_SECONDS,
    });
    return preview;
  } catch {
    return null;
  }
}
