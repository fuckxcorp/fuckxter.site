export const MAX_POST_CHARS = 1000;
export const MAX_VERIFIED_POST_CHARS = 5000;
export const MAX_COMMENT_CHARS = 1000;
export const MAX_DM_CHARS = 1000;
export const MAX_POST_MEDIA = 9;
export const MAX_FREE_UPLOAD_BYTES = 30 * 1024 * 1024;
export const MAX_VERIFIED_UPLOAD_BYTES = 100 * 1024 * 1024;

export type RichTextToken =
  | { kind: "text"; value: string }
  | { kind: "link"; href: string; label: string }
  | { kind: "hashtag"; tag: string; href: string; label: string }
  | { kind: "mention"; handle: string; href: string; label: string }
  | { kind: "bold"; value: string }
  | { kind: "italic"; value: string }
  | { kind: "code"; value: string }
  | { kind: "strike"; value: string };

const RICH_PATTERN =
  /(fk:\/\/https?:\/\/[^\s<>"']+|https?:\/\/[^\s<>"']+|(?<![A-Za-z0-9_])#([\p{L}\p{N}_]{1,40})|(?<![A-Za-z0-9._%+-])@([\p{L}\p{N}\p{M}_-]{2,32}))/giu;
const INLINE_MD_PATTERN =
  /(`([^`\n]{1,120})`|~~([^\n~]{1,200})~~|\*\*([^\n*]{1,240})\*\*|(?<!\*)\*([^\s*\n][^\n*]{0,200}?)\*(?!\*))/gu;
const TRAILING_PUNCTUATION = /[.,!?;:，。！？；：)}\]》”’"']+$/u;

function tokenizeInlineMarkdown(text: string): RichTextToken[] {
  const out: RichTextToken[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_MD_PATTERN)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      out.push({ kind: "text", value: text.slice(cursor, idx) });
    }
    if (match[2] !== undefined) {
      out.push({ kind: "code", value: match[2] });
    } else if (match[3] !== undefined) {
      out.push({ kind: "strike", value: match[3] });
    } else if (match[4] !== undefined) {
      out.push({ kind: "bold", value: match[4] });
    } else if (match[5] !== undefined) {
      out.push({ kind: "italic", value: match[5] });
    }
    cursor = idx + match[0].length;
  }
  if (cursor < text.length) {
    out.push({ kind: "text", value: text.slice(cursor) });
  }
  return out;
}

export function tokenizeRichText(
  value: string,
  allowMarkdown = false,
): RichTextToken[] {
  const tokens: RichTextToken[] = [];
  const pushPlain = (chunk: string) => {
    if (!chunk) return;
    if (allowMarkdown) tokens.push(...tokenizeInlineMarkdown(chunk));
    else tokens.push({ kind: "text", value: chunk });
  };
  let lastIndex = 0;

  for (const match of value.matchAll(RICH_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      pushPlain(value.slice(lastIndex, index));
    }
    const raw = match[0];
    const hashTag = match[2];
    const mentionHandle = match[3];

    if (hashTag) {
      tokens.push({
        kind: "hashtag",
        tag: hashTag,
        href: `/?q=${encodeURIComponent(`#${hashTag}`)}`,
        label: `#${hashTag}`,
      });
    } else if (mentionHandle) {
      tokens.push({
        kind: "mention",
        handle: mentionHandle,
        href: `/user/${encodeURIComponent(mentionHandle)}`,
        label: `@${mentionHandle}`,
      });
    } else {
      let token = raw;
      const trailing = token.match(TRAILING_PUNCTUATION)?.[0] ?? "";
      if (trailing) token = token.slice(0, -trailing.length);

      if (token.startsWith("fk://")) {
        pushPlain(token.slice("fk://".length));
      } else if (token) {
        tokens.push({ kind: "link", href: token, label: token });
      }
      if (trailing) {
        pushPlain(trailing);
      }
    }
    lastIndex = index + raw.length;
  }

  if (lastIndex < value.length) {
    pushPlain(value.slice(lastIndex));
  }
  return tokens;
}

export function extractMentions(value: string): string[] {
  const handles = new Set<string>();
  for (const token of tokenizeRichText(value)) {
    if (token.kind === "mention") {
      handles.add(token.handle);
      if (handles.size >= 8) break;
    }
  }
  return [...handles];
}

export function extractFirstExternalUrl(value: string): string | null {
  for (const token of tokenizeRichText(value)) {
    if (token.kind === "link" && /^https?:\/\//i.test(token.href)) {
      return token.href;
    }
  }
  return null;
}

/** 稳定的 FNV-1a 8 分片哈希，边缘渲染与客户端水合共享同一实现。 */
export function postShard(id: string): string {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return String(Math.abs(hash) % 8);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface RichMentionTarget {
  handle: string;
  nameGradient?: string | null;
  accentColor?: string | null;
}

export function renderRichTextHtml(
  value: string,
  allowMarkdown = false,
  mentions?: Record<string, RichMentionTarget>,
): string {
  return tokenizeRichText(value, allowMarkdown)
    .map((token) => {
      if (token.kind === "link") {
        return `<a class="inline-link" href="${escapeHtml(token.href)}">${escapeHtml(token.label)}</a>`;
      }
      if (token.kind === "hashtag") {
        return `<a class="inline-link inline-hashtag" href="${escapeHtml(token.href)}">${escapeHtml(token.label)}</a>`;
      }
      if (token.kind === "mention") {
        const info = mentions?.[token.handle.normalize("NFKC").toLowerCase()];
        if (mentions && !info) {
          return escapeHtml(token.label);
        }
        const targetHandle = info?.handle ?? token.handle;
        const gradAttr =
          info?.nameGradient && info.nameGradient !== "none"
            ? ` data-name-gradient="${escapeHtml(info.nameGradient)}"`
            : "";
        const colorAttr =
          !gradAttr && info?.accentColor
            ? ` style="color:${escapeHtml(info.accentColor)}"`
            : "";
        return `<a class="inline-link inline-mention" href="/user/${encodeURIComponent(targetHandle)}"${gradAttr}${colorAttr}>@${escapeHtml(targetHandle)}</a>`;
      }
      if (token.kind === "bold") {
        return `<strong class="md-bold">${escapeHtml(token.value)}</strong>`;
      }
      if (token.kind === "italic") {
        return `<em class="md-italic">${escapeHtml(token.value)}</em>`;
      }
      if (token.kind === "code") {
        return `<code class="md-code">${escapeHtml(token.value)}</code>`;
      }
      if (token.kind === "strike") {
        return `<del class="md-strike">${escapeHtml(token.value)}</del>`;
      }
      return escapeHtml(token.value);
    })
    .join("");
}
