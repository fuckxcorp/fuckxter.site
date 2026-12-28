import {
  extractFirstExternalUrl,
  postShard as sharedPostShard,
  tokenizeRichText,
} from "../../../shared/rich-text";
import { getLinkPreview, votePostPoll } from "../api/posts";
import { getLocale, t } from "../i18n";
import { postPath } from "../core/urls";
import type {
  Post,
  PostMedia,
  PostMentionInfo,
  PostPoll,
  UserCosmetics,
} from "../core/types";
import { apiEndpoint } from "../core/http";

export const ICONS = {
  reply:
    '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="2.2" aria-hidden="true"><path d="M3.5 3.5h16v11H10.5L5.5 20.5v-6h-2z"></path></svg>',
  repost:
    '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="2.2" aria-hidden="true"><path d="M16 2.5 21 7.5 16 12.5"></path><path d="M3.5 10.5V6.5h17.5"></path><path d="M8 21.5 3 16.5 8 11.5"></path><path d="M20.5 13.5v4H3"></path></svg>',
  heart:
    '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="2.2" aria-hidden="true"><path d="M12 20.5 3.5 12 3.5 7.2 8 3.5 12 7.2 16 3.5 20.5 7.2 20.5 12Z"></path></svg>',
  share:
    '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><path d="M16 6l-4-4-4 4"></path><path d="M12 2v13"></path></svg>',
  copy: '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg>',
  bookmark:
    '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>',
  edit: '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4z"></path></svg>',
  trash:
    '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 15H6L5 6"></path><path d="M10 11v5"></path><path d="M14 11v5"></path></svg>',
  pin: '<svg class="action-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"></path><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"></path></svg>',
  verified:
    '<svg class="verified" viewBox="0 0 24 24" aria-label="认证账号" role="img"><path fill="currentColor" d="M12 1.5l2.6 2 3.2-.4 1.2 3 3 1.2-.4 3.2 2 2.5-2 2.5.4 3.2-3 1.2-1.2 3-3.2-.4-2.6 2-2.6-2-3.2.4-1.2-3-3-1.2.4-3.2-2-2.5 2-2.5-.4-3.2 3-1.2 1.2-3 3.2.4z"></path><path class="verified-check" d="M10.7 15.9l-3-3 1.3-1.3 1.7 1.7 4.3-4.3 1.3 1.3z"></path></svg>',
};

const AVATAR_GRADIENTS: [number, number][] = [
  [24, 334],
  [258, 231],
  [190, 218],
  [160, 174],
  [348, 330],
  [38, 28],
];

export function avatarGradient(handle: string): string {
  const hash = [...handle].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const [from, to] = AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
  return `background-image: linear-gradient(115deg, hsl(${from} 44% 72%), hsl(${to} 48% 58%), hsl(${from} 38% 66%)); background-size: 220% 100%;`;
}

export function relativeTime(iso: string): string {
  const diffSeconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (diffSeconds < 60) return t("刚刚");
  if (diffSeconds < 3600) return t(`${Math.floor(diffSeconds / 60)}分钟前`);
  if (diffSeconds < 86_400) return t(`${Math.floor(diffSeconds / 3600)}小时前`);
  if (diffSeconds < 86_400 * 7)
    return t(`${Math.floor(diffSeconds / 86_400)}天前`);
  return new Date(iso).toLocaleDateString(getLocale(), {
    month: "numeric",
    day: "numeric",
  });
}

export function fmtCount(n: number): string {
  if (n < 10_000) return String(n);
  const wan = n / 10_000;
  return t(`${wan >= 10 ? Math.round(wan) : Math.round(wan * 10) / 10}万`);
}

const activeCountRolls = new WeakMap<
  HTMLElement,
  { animations: Animation[]; cleanup: () => void }
>();

/**
 * 非線性滾動＋動態模糊跳字動畫：
 * 數字遞增時舊數向上模糊飛出、新數自下方由模糊轉清晰回彈到位；遞減時反向。
 */
export function animateCountText(
  element: HTMLElement,
  nextText: string,
  prevValue: number,
  nextValue: number,
): void {
  const prevText = element.dataset.countText ?? element.textContent ?? "";
  element.dataset.countText = nextText;

  const existing = activeCountRolls.get(element);
  if (existing) {
    for (const anim of existing.animations) anim.cancel();
    existing.cleanup();
    activeCountRolls.delete(element);
  }

  if (
    prevValue === nextValue ||
    prevText === nextText ||
    !element.isConnected ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    element.textContent = nextText;
    return;
  }

  const direction = nextValue > prevValue ? 1 : -1;
  const outSpan = el("span", "count-roll-out");
  outSpan.textContent = prevText;
  outSpan.setAttribute("aria-hidden", "true");

  const inSpan = el("span", "count-roll-in");
  inSpan.textContent = nextText;

  element.classList.add("is-rolling");
  element.replaceChildren(outSpan, inSpan);

  const outAnim = outSpan.animate(
    [
      {
        transform: "translate3d(0, 0, 0) scale(1)",
        filter: "blur(0px)",
        opacity: 1,
      },
      {
        transform: `translate3d(0, ${-direction * 85}%, 0) scale(0.86)`,
        filter: "blur(4.5px)",
        opacity: 0,
      },
    ],
    {
      duration: 280,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "forwards",
    },
  );

  const inAnim = inSpan.animate(
    [
      {
        transform: `translate3d(0, ${direction * 85}%, 0) scale(0.86)`,
        filter: "blur(4.5px)",
        opacity: 0,
      },
      {
        transform: "translate3d(0, 0, 0) scale(1)",
        filter: "blur(0px)",
        opacity: 1,
      },
    ],
    {
      duration: 340,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      fill: "forwards",
    },
  );

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    element.classList.remove("is-rolling");
    element.textContent = element.dataset.countText ?? nextText;
  };
  const record = { animations: [outAnim, inAnim], cleanup };
  activeCountRolls.set(element, record);

  void Promise.allSettled([outAnim.finished, inAnim.finished]).then(() => {
    if (activeCountRolls.get(element) !== record) return;
    activeCountRolls.delete(element);
    cleanup();
  });
}

export function updateActionCount(
  button: HTMLElement | null | undefined,
  nextCount: number,
  animate = true,
): void {
  if (!button) return;
  const prevCount = Number(button.dataset.count ?? "0");
  const safeNext = Math.max(0, nextCount);
  button.dataset.count = String(safeNext);
  const counter = button.querySelector<HTMLElement>(".action-count");
  if (!counter) return;
  const nextText = safeNext > 0 ? fmtCount(safeNext) : "";
  if (animate) {
    animateCountText(counter, nextText, prevCount, safeNext);
  } else {
    counter.dataset.countText = nextText;
    counter.textContent = nextText;
  }
}

export function collapseSubmenus(
  scope: ParentNode,
  except?: HTMLElement | null,
): void {
  scope.querySelectorAll<HTMLElement>(".submenu").forEach((submenu) => {
    if (submenu === except || submenu.hidden) return;
    hidePanel(submenu);
    submenu.parentElement
      ?.querySelector<HTMLElement>(".menu-expandable")
      ?.setAttribute("aria-expanded", "false");
  });
}

const PANEL_EXIT_MS = 360;
const closingTimers = new WeakMap<HTMLElement, number>();

export function showPanel(panel: HTMLElement): void {
  const timer = closingTimers.get(panel);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    closingTimers.delete(panel);
  }
  panel.classList.remove("is-closing");
  panel.hidden = false;
  if (panel.matches(".account-menu .submenu") && innerWidth <= 640) {
    for (const name of [
      "max-height",
      "overflow-y",
      "bottom",
      "top",
      "transform-origin",
    ]) {
      panel.style.removeProperty(name);
    }
  }
  if (panel.matches(".account-menu .submenu") && innerWidth > 640) {
    const row = panel.parentElement!;
    const trigger = row.querySelector<HTMLElement>(".menu-expandable")!;
    const anchor = row.getBoundingClientRect();
    panel.style.maxHeight = `${innerHeight - 16}px`;
    panel.style.overflowY = "auto";
    panel.style.bottom = "auto";
    const top = Math.max(
      8,
      Math.min(anchor.top - 6, innerHeight - panel.offsetHeight - 8),
    );
    panel.style.top = `${top - anchor.top}px`;
    panel.style.transformOrigin = `100% ${trigger.getBoundingClientRect().top + trigger.offsetHeight / 2 - top}px`;
  }
}

export function isPanelOpen(panel: HTMLElement): boolean {
  return !panel.hidden && !panel.classList.contains("is-closing");
}

export function hidePanel(panel: HTMLElement): void {
  if (panel.hidden || closingTimers.has(panel)) return;
  panel.classList.add("is-closing");
  const timer = window.setTimeout(() => {
    closingTimers.delete(panel);
    panel.classList.remove("is-closing");
    panel.hidden = true;
  }, PANEL_EXIT_MS);
  closingTimers.set(panel, timer);
}

export function applyNameGradient(
  node: HTMLElement,
  cosmetics?: UserCosmetics | null,
): void {
  const grad = cosmetics?.nameGradient;
  if (grad && grad !== "none") {
    node.dataset.nameGradient = grad;
  } else {
    delete node.dataset.nameGradient;
  }
}

/** 即時同步單張帖子卡片的置頂狀態（置頂徽章、高亮實心圖釘按鈕與微彈跳動效）。 */
export function syncPostPinnedUI(
  article: HTMLElement,
  pinned: boolean,
  animateIcon = false,
): void {
  article.classList.toggle("is-pinned-post", pinned);
  const pinBtn = article.querySelector<HTMLButtonElement>(
    '.action[data-action="pin"]',
  );
  if (pinBtn) {
    pinBtn.classList.toggle("is-pinned", pinned);
    const label = t(pinned ? "取消置顶" : "置顶到主页");
    pinBtn.title = label;
    pinBtn.setAttribute("aria-label", label);
    pinBtn.setAttribute("aria-pressed", String(pinned));
    if (animateIcon) {
      pinBtn.classList.remove("is-pin-pop");
      void pinBtn.offsetWidth;
      pinBtn.classList.add("is-pin-pop");
    }
  }
  const head = article.querySelector<HTMLElement>(".post-head");
  if (!head) return;
  const existingPill = head.querySelector<HTMLElement>(".post-pinned-pill");
  if (pinned) {
    if (!existingPill) {
      const pill = el("span", "post-pinned-pill");
      pill.textContent = t("置顶");
      const meta = head.querySelector<HTMLElement>(".post-meta");
      if (meta) meta.before(pill);
      else head.append(pill);
    }
  } else {
    existingPill?.remove();
  }
}

/** 透過 FLIP + WAAPI 非線性緩動流暢重排帖子卡片位置（置頂滑向頂部、其餘卡片平滑讓位）。 */
export function animateFlipReorder(
  nodes: HTMLElement[],
  mutateDom: () => void,
  highlightNode?: HTMLElement | null,
): void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    mutateDom();
    return;
  }
  const before = new Map<HTMLElement, DOMRect>();
  for (const node of nodes) {
    if (!node.isConnected || node.classList.contains("post-placeholder")) {
      continue;
    }
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    before.set(node, rect);
  }
  mutateDom();
  for (const [node, first] of before) {
    if (!node.isConnected) continue;
    const last = node.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    const isHighlight = node === highlightNode;
    if (!isHighlight && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    if (isHighlight) {
      node.style.position = "relative";
      node.style.zIndex = "5";
      const anim = node.animate(
        [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.985)`,
          },
          {
            transform: `translate3d(${dx * 0.12}px, ${dy * 0.12}px, 0) scale(1.012)`,
            offset: 0.62,
          },
          {
            transform: "translate3d(0, 0, 0) scale(1)",
          },
        ],
        {
          duration: 540,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        },
      );
      void anim.finished
        .catch(() => {})
        .finally(() => {
          node.style.position = "";
          node.style.zIndex = "";
        });
    } else {
      node.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        {
          duration: 480,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        },
      );
    }
  }
}

export function renderRichText(
  value: string,
  allowMarkdown = false,
  mentions?: Record<string, PostMentionInfo>,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const token of tokenizeRichText(value, allowMarkdown)) {
    if (token.kind === "text") {
      fragment.append(document.createTextNode(token.value));
      continue;
    }
    if (token.kind === "link") {
      const link = el("a", "inline-link");
      link.href = token.href;
      link.textContent = token.label;
      fragment.append(link);
      continue;
    }
    if (token.kind === "mention") {
      const key = token.handle.normalize("NFKC").toLowerCase();
      const info = mentions?.[key];
      // 若後端已解析 mentions 映射但找不到該帳號，說明是不存在的用戶，保持普通正文不變色不跳轉
      if (mentions && !info) {
        fragment.append(document.createTextNode(token.label));
        continue;
      }
      const targetHandle = info?.handle ?? token.handle;
      const link = el("a", "inline-link inline-mention");
      link.href = `/user/${encodeURIComponent(targetHandle)}`;
      link.dataset.mention = targetHandle;
      link.textContent = `@${targetHandle}`;
      if (info?.nameGradient && info.nameGradient !== "none") {
        link.dataset.nameGradient = info.nameGradient;
      } else if (info?.accentColor) {
        link.style.color = info.accentColor;
      }
      fragment.append(link);
      continue;
    }
    if (token.kind === "hashtag") {
      const link = el("a", "inline-link");
      link.href = token.href;
      link.dataset.hashtag = token.tag;
      link.textContent = token.label;
      fragment.append(link);
      continue;
    }
    if (token.kind === "bold") {
      const strong = el("strong", "md-bold");
      strong.textContent = token.value;
      fragment.append(strong);
      continue;
    }
    if (token.kind === "italic") {
      const em = el("em", "md-italic");
      em.textContent = token.value;
      fragment.append(em);
      continue;
    }
    if (token.kind === "code") {
      const code = el("code", "md-code");
      code.textContent = token.value;
      fragment.append(code);
      continue;
    }
    if (token.kind === "strike") {
      const del = el("del", "md-strike");
      del.textContent = token.value;
      fragment.append(del);
    }
  }
  return fragment;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

export function actionButton(
  action: string,
  icon: string,
  label: string,
  count: number,
): HTMLButtonElement {
  const translated = t(label);
  const btn = el("button", "action");
  btn.type = "button";
  btn.dataset.action = action;
  btn.dataset.count = String(count);
  btn.setAttribute("aria-label", translated);
  btn.title = translated;
  if (action === "repost") btn.setAttribute("aria-haspopup", "menu");
  btn.innerHTML = `${icon}<span class="action-count"></span>`;
  btn.querySelector(".action-count")!.textContent =
    count > 0 ? fmtCount(count) : "";
  return btn;
}

export function followButton(post: Post): HTMLButtonElement {
  const button = el("button", "follow-btn");
  button.type = "button";
  button.dataset.handle = post.author.handle;
  button.hidden = Boolean(post.viewer?.isAuthor);
  setFollowButtonState(button, Boolean(post.viewer?.followingAuthor));
  return button;
}

export function setFollowButtonState(
  button: HTMLButtonElement,
  following: boolean,
): void {
  button.dataset.following = String(following);
  button.textContent = t(following ? "已关注" : "关注");
  button.classList.toggle("is-following", following);
}

export function postMetaText(
  post: Post,
  timeMode: "relative" | "absolute",
): string {
  const stamp =
    timeMode === "relative"
      ? relativeTime(post.createdAt)
      : new Date(post.createdAt).toLocaleString(getLocale());
  const views = post.stats.views ?? 0;
  return `@${post.author.handle} · ${stamp}${
    views > 0 ? ` · ${t(`${fmtCount(views)} 次浏览`)}` : ""
  }`;
}

export function postHead(
  post: Post,
  timeMode: "relative" | "absolute",
  showFollow = true,
) {
  const head = el("header", "post-head");
  const name = el("span", "post-name");
  name.textContent = post.author.name;
  applyNameGradient(name, post.author.cosmetics);
  head.append(name);
  if (post.author.verified)
    head.insertAdjacentHTML("beforeend", ICONS.verified);
  if (post.author.cosmetics?.flair) {
    const flair = el("span", "user-flair-pill");
    flair.textContent = post.author.cosmetics.flair;
    if (post.author.cosmetics.accentColor) {
      flair.style.setProperty(
        "--flair-accent",
        post.author.cosmetics.accentColor,
      );
    }
    head.append(flair);
  }
  if (post.pinned) {
    const pinBadge = el("span", "post-pinned-pill");
    pinBadge.textContent = t("置顶");
    head.append(pinBadge);
  }
  const meta = el("span", "post-meta");
  meta.textContent = postMetaText(post, timeMode);
  head.append(meta);

  if (post.visibility && post.visibility !== "public") {
    const label = el("span", "post-visibility");
    label.textContent = t(
      post.visibility === "private" ? "私密贴" : "仅互关可见",
    );
    head.append(label);
  }
  if (showFollow) head.append(followButton(post));
  return head;
}

const mediaObservers = new WeakMap<HTMLElement, ResizeObserver>();
const trackedInlineVideos = new Set<HTMLVideoElement>();
const visibleInlineVideos = new Set<HTMLVideoElement>();
let inlineVideoObserver: IntersectionObserver | null = null;
let inlineVideoVisibilityBound = false;

export function isVideoMedia(
  media: Pick<PostMedia, "contentType"> | null | undefined,
): boolean {
  return Boolean(media?.contentType?.toLowerCase().startsWith("video/"));
}

export function isGifMedia(
  media: Pick<PostMedia, "contentType"> | null | undefined,
): boolean {
  return media?.contentType?.toLowerCase() === "image/gif";
}

function shouldAutoplayInlineVideo(): boolean {
  if (typeof document === "undefined") return false;
  if (document.hidden) return false;
  if (document.documentElement.classList.contains("viewer-open")) return false;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  return true;
}

function syncInlineVideoPlayback(video: HTMLVideoElement): void {
  if (
    video.isConnected &&
    visibleInlineVideos.has(video) &&
    shouldAutoplayInlineVideo()
  ) {
    video.muted = true;
    void video.play().catch(() => {});
  } else {
    video.pause();
  }
}

function ensureInlineVideoObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!inlineVideoVisibilityBound && typeof document !== "undefined") {
    inlineVideoVisibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      for (const video of trackedInlineVideos) syncInlineVideoPlayback(video);
    });
  }
  if (!inlineVideoObserver) {
    inlineVideoObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const video = entry.target as HTMLVideoElement;
          if (entry.isIntersecting) visibleInlineVideos.add(video);
          else visibleInlineVideos.delete(video);
          syncInlineVideoPlayback(video);
        }
      },
      { rootMargin: "100px 0px", threshold: 0.2 },
    );
  }
  return inlineVideoObserver;
}

export function observeInlineVideo(video: HTMLVideoElement): void {
  trackedInlineVideos.add(video);
  ensureInlineVideoObserver()?.observe(video);
}

export function observeInlineVideos(root: ParentNode): void {
  for (const video of root.querySelectorAll<HTMLVideoElement>(
    "video.media-video",
  )) {
    observeInlineVideo(video);
  }
}

export function pauseAllInlineVideos(): void {
  for (const video of trackedInlineVideos) {
    video.pause();
  }
}

export function resumeVisibleInlineVideos(): void {
  if (!shouldAutoplayInlineVideo()) return;
  for (const video of visibleInlineVideos) {
    if (video.isConnected) {
      video.muted = true;
      void video.play().catch(() => {});
    }
  }
}

export function disposePostMedia(root: HTMLElement): void {
  for (const node of root.querySelectorAll<HTMLElement>(".media-carousel")) {
    mediaObservers.get(node)?.disconnect();
  }
  for (const video of root.querySelectorAll<HTMLVideoElement>(
    "video.media-video",
  )) {
    video.pause();
    inlineVideoObserver?.unobserve(video);
    trackedInlineVideos.delete(video);
    visibleInlineVideos.delete(video);
  }
}

export function setMediaVideo(
  video: HTMLVideoElement,
  media: PostMedia,
  autoplay = true,
): void {
  const source = media.url.startsWith("/") ? apiEndpoint(media.url) : media.url;
  video.src = source;
  video.dataset.fullSrc = source;
  video.dataset.contentType = media.contentType;
  video.setAttribute("aria-label", media.alt);
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.disablePictureInPicture = true;
  if (autoplay) observeInlineVideo(video);
}

export function setMediaImage(
  image: HTMLImageElement,
  media: PostMedia,
  loading: "eager" | "lazy" = "lazy",
): void {
  const source = media.url.startsWith("/") ? apiEndpoint(media.url) : media.url;
  const preview = new URL(source, location.href);
  if (
    !media.hdr &&
    !isVideoMedia(media) &&
    !isGifMedia(media) &&
    preview.pathname.startsWith("/media/")
  ) {
    preview.searchParams.set("preview", "640");
    image.dataset.fullSrc = source;
  }
  image.src = preview.toString();
  image.alt = media.alt;
  image.loading = loading;
  image.decoding = "async";
  image.fetchPriority = loading === "eager" ? "high" : "low";
  image.referrerPolicy = "no-referrer";
}

export function applyComicMediaLayout(
  list: HTMLElement,
  count: number,
  carousel = false,
): void {
  if (carousel || count <= 2) return;
  list.classList.add("is-comic");
  list.dataset.comicCount = count >= 3 && count <= 9 ? String(count) : "many";
}

export function createMediaNode(
  media: PostMedia,
  loading: "eager" | "lazy" = "lazy",
  carousel = false,
): HTMLElement {
  const videoItem = isVideoMedia(media);
  const node = el(
    "div",
    videoItem ? "media is-video" : media.hdr ? "media is-hdr" : "media",
  );
  if (videoItem) {
    const video = el("video", "media-video");
    setMediaVideo(video, media, true);
    node.append(video);
    const badge = el("span", "media-kind-badge");
    badge.textContent = "VIDEO";
    node.append(badge);
    return node;
  }

  const image = el("img", "media-image");
  setMediaImage(image, media, loading);
  node.append(image);
  if (carousel) {
    const preview = el("button", "media-preview-open");
    preview.type = "button";
    preview.textContent = t("图片预览 ↗");
    preview.setAttribute("aria-haspopup", "dialog");
    preview.hidden = true;
    preview.addEventListener("click", (event) => {
      event.stopPropagation();
      image.click();
    });
    node.append(preview);
    const size = () => {
      const tall = image.naturalHeight > image.naturalWidth * 2;
      node.classList.toggle("is-tall", tall);
      preview.hidden = !tall;
    };
    image.addEventListener("load", size, { once: true });
    if (image.complete && image.naturalWidth) size();
  }
  if (isGifMedia(media)) {
    const badge = el("span", "media-kind-badge");
    badge.textContent = "GIF";
    node.append(badge);
  }
  if (media.hdr) {
    const badge = el("span", "media-hdr-badge");
    badge.textContent = "HDR";
    badge.title = "这条图片按 HDR 显示：在支持 HDR 的屏幕上不做 SDR 压暗";
    node.append(badge);
  }
  return node;
}

export function postMedia(post: Post, carousel = false): HTMLElement {
  const list = el("div", "media-list");
  const count = post.media?.length ?? 0;
  if (carousel && count > 3) list.classList.add("is-scrollable");
  applyComicMediaLayout(list, count, carousel);
  for (const media of post.media ?? []) {
    list.append(createMediaNode(media, "lazy", carousel));
  }
  if (!carousel || (post.media?.length ?? 0) < 2) return list;
  list.classList.add("is-scrollable");
  list.tabIndex = 0;
  list.setAttribute("aria-label", "帖子图片，左右方向键切换");
  const wrap = el("div", "media-carousel");
  const prev = el("button", "media-nav is-prev");
  const next = el("button", "media-nav is-next");
  prev.type = next.type = "button";
  prev.setAttribute("aria-label", "上一张图片");
  next.setAttribute("aria-label", "下一张图片");
  prev.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>';
  next.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6"/></svg>';
  const sync = () => {
    const left = list.scrollLeft > 2;
    const right = list.scrollWidth - list.clientWidth - list.scrollLeft > 2;
    wrap.classList.toggle("has-prev", left);
    wrap.classList.toggle("has-next", right);
    prev.hidden = !left;
    next.hidden = !right;
  };
  const move = (direction: number) => {
    const items = [...list.children] as HTMLElement[];
    const start = items[0].offsetLeft;
    const positions = items.map((item) => item.offsetLeft - start);
    const target =
      direction > 0
        ? positions.find((position) => position > list.scrollLeft + 2)
        : positions.findLast((position) => position < list.scrollLeft - 2);
    list.scrollTo({
      left: target ?? (direction > 0 ? list.scrollWidth : 0),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };
  for (const [button, direction] of [
    [prev, -1],
    [next, 1],
  ] as const) {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      move(direction);
    });
  }
  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    move(event.key === "ArrowRight" ? 1 : -1);
  });
  list.addEventListener("scroll", sync, { passive: true });
  list.addEventListener("load", () => queueMicrotask(sync), true);
  wrap.append(list, prev, next);
  const observer = new ResizeObserver(sync);
  observer.observe(list);
  mediaObservers.set(wrap, observer);
  sync();
  return wrap;
}

export function authorAvatar(
  handle: string,
  name: string,
  className = "avatar",
  avatarUrl?: string | null,
  cosmetics?: UserCosmetics | null,
): HTMLAnchorElement {
  const avatar = el("a", `${className} avatar-link`);
  avatar.dataset.handle = handle;
  avatar.href = `/user/${encodeURIComponent(handle)}`;
  avatar.setAttribute("style", avatarGradient(handle));
  if (cosmetics?.frame && cosmetics.frame !== "none") {
    avatar.dataset.avatarFrame = cosmetics.frame;
    if (cosmetics.accentColor) {
      avatar.style.setProperty("--frame-accent", cosmetics.accentColor);
    }
  }
  const fallback = el("span", "avatar-fallback");
  fallback.textContent = [...name.trim()][0]?.toLocaleUpperCase() ?? "?";
  const image = el("img", "avatar-image");
  const hasRealAvatar = Boolean(avatarUrl);
  image.src =
    avatarUrl && avatarUrl.startsWith("/")
      ? apiEndpoint(avatarUrl)
      : avatarUrl || "/user.avif";
  image.alt = name;
  image.loading = "lazy";
  image.decoding = "async";
  image.fetchPriority = "low";
  if (hasRealAvatar) {
    avatar.classList.add("has-avatar-image");
    image.addEventListener("error", () => {
      avatar.classList.remove("has-avatar-image");
    });
  }
  avatar.append(fallback, image);
  avatar.title = `查看 @${handle} 的主页`;
  avatar.setAttribute("aria-label", `查看 ${name}（@${handle}）的主页`);
  return avatar;
}

export function postShard(id: string): string {
  return sharedPostShard(id);
}

export function renderPostSource(post: Post, carousel = false): HTMLElement {
  const box = el("div", "post-source");
  const source = post.source;
  if (!source) {
    box.textContent = t("原帖已不可用。");
    return box;
  }
  const head = el("div", "post-source-head");
  const avatar = authorAvatar(
    source.author.handle,
    source.author.name,
    "avatar post-source-avatar",
    source.author.avatarUrl,
  );
  const link = el("a", "inline-link post-source-link");
  link.href = postPath(source);
  const author = el("strong");
  author.textContent = `${source.author.name} @${source.author.handle}`;
  const text = el("p", "post-source-text");
  text.textContent = source.text;
  link.append(author, text);
  head.append(avatar, link);
  box.append(head);
  if (source.media?.length) box.append(postMedia(source, carousel));
  const open = el("a", "inline-link post-source-open");
  open.href = postPath(source);
  open.textContent = t("查看原帖 ↗");
  box.append(open);
  return box;
}

export function renderPostPoll(postId: string, initial: PostPoll): HTMLElement {
  const box = el("div", "post-poll");
  let state = initial;
  let voting = false;

  const formatRemaining = (iso: string, expired: boolean): string => {
    if (expired) return t("投票已截止");
    const diff = Date.parse(iso) - Date.now();
    if (!Number.isFinite(diff) || diff <= 0) return t("投票已截止");
    const hours = Math.floor(diff / 3600_000);
    if (hours >= 24) return t(`剩余 ${Math.ceil(hours / 24)} 天`);
    if (hours >= 1) return t(`剩余 ${hours} 小时`);
    return t(`剩余 ${Math.max(1, Math.ceil(diff / 60_000))} 分钟`);
  };

  const draw = () => {
    const showResults = state.expired || state.viewerChoice !== null;
    box.classList.toggle("has-results", showResults);

    const list = el("div", "post-poll-options");
    state.options.forEach((opt, idx) => {
      const pct =
        state.totalVotes > 0
          ? Math.round((opt.votes / state.totalVotes) * 100)
          : 0;
      const isChosen = state.viewerChoice === idx;
      const btn = el("button", `post-poll-opt${isChosen ? " is-chosen" : ""}`);
      btn.type = "button";
      btn.disabled = showResults || voting;

      const fill = el("span", "post-poll-fill");
      fill.style.width = showResults ? `${pct}%` : "0%";
      const label = el("span", "post-poll-label");
      label.textContent = isChosen ? `✓ ${opt.text}` : opt.text;
      btn.append(fill, label);

      if (showResults) {
        const pctEl = el("span", "post-poll-pct");
        pctEl.textContent = `${pct}%`;
        btn.append(pctEl);
      }

      if (!showResults) {
        btn.addEventListener("click", async (event) => {
          event.stopPropagation();
          if (voting) return;
          voting = true;
          draw();
          try {
            state = await votePostPoll(postId, idx);
          } catch (error) {
            showToast(
              error instanceof Error ? error.message : "投票失败，请先登录",
            );
          } finally {
            voting = false;
            draw();
          }
        });
      }
      list.append(btn);
    });

    const foot = el("div", "post-poll-meta");
    foot.textContent = `${t(`共 ${fmtCount(state.totalVotes)} 票`)} · ${formatRemaining(state.expiresAt, state.expired)}`;
    box.replaceChildren(list, foot);
  };

  draw();
  return box;
}

let linkPreviewObserver: IntersectionObserver | null = null;
const pendingPreviewHosts = new WeakMap<HTMLElement, string>();

export function renderLinkPreviewHost(url: string): HTMLElement {
  const host = el("div", "post-link-preview-host");
  host.hidden = true;
  pendingPreviewHosts.set(host, url);

  const hydrate = async () => {
    const targetUrl = pendingPreviewHosts.get(host);
    if (!targetUrl) return;
    pendingPreviewHosts.delete(host);
    const preview = await getLinkPreview(targetUrl);
    if (!preview || !host.isConnected) return;

    const card = el("a", "link-preview-card");
    card.href = preview.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.addEventListener("click", (e) => e.stopPropagation());

    if (preview.image) {
      const thumb = el("div", "link-preview-thumb");
      const img = document.createElement("img");
      img.src = preview.image;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("error", () => thumb.remove());
      thumb.append(img);
      card.append(thumb);
    }

    const info = el("div", "link-preview-body");
    const site = el("span", "link-preview-site");
    site.textContent = preview.siteName;
    const title = el("strong", "link-preview-title");
    title.textContent = preview.title;
    info.append(site, title);
    if (preview.description) {
      const desc = el("p", "link-preview-desc");
      desc.textContent = preview.description;
      info.append(desc);
    }
    card.append(info);
    host.replaceChildren(card);
    host.hidden = false;
  };

  if (typeof IntersectionObserver !== "undefined") {
    if (!linkPreviewObserver) {
      linkPreviewObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const target = entry.target as HTMLElement;
            linkPreviewObserver?.unobserve(target);
            const targetUrl = pendingPreviewHosts.get(target);
            if (targetUrl) {
              target.dispatchEvent(new CustomEvent("fxter:hydrate-preview"));
            }
          }
        },
        { rootMargin: "200px 0px" },
      );
    }
    host.addEventListener("fxter:hydrate-preview", () => void hydrate(), {
      once: true,
    });
    linkPreviewObserver.observe(host);
  } else {
    void hydrate();
  }
  return host;
}

export function renderPost(
  post: Post,
  showFollow = true,
  carousel = false,
): HTMLElement {
  const article = el("article", "post");
  article.dataset.postId = post.id;
  if (post.pinned) article.classList.add("is-pinned-post");
  const permalink = el("a", "post-permalink");
  permalink.href = postPath(post);
  permalink.setAttribute("aria-label", `打开 ${post.author.name} 的帖子`);
  const linkText = el("span", "sr-only");
  linkText.textContent = "查看帖子";
  permalink.append(linkText);
  article.append(permalink);
  article.dataset.handle = post.author.handle;
  if (post.sourcePostId) article.dataset.sourcePostId = post.sourcePostId;

  const avatar = authorAvatar(
    post.author.handle,
    post.author.name,
    "avatar",
    post.author.avatarUrl,
    post.author.cosmetics,
  );

  const body = el("div", "post-body");
  body.append(postHead(post, "relative", showFollow));

  const contentWrap = el("div", "post-content-inner");
  const text = el("p", "post-text");
  text.append(
    renderRichText(post.text, Boolean(post.author.verified), post.mentions),
  );
  if (post.repostKind !== "repost") contentWrap.append(text);
  if (post.repostKind) contentWrap.append(renderPostSource(post, carousel));
  if (post.media?.length && post.repostKind !== "repost")
    contentWrap.append(postMedia(post, carousel));
  if (post.poll && post.repostKind !== "repost")
    contentWrap.append(renderPostPoll(post.id, post.poll));
  const externalUrl =
    post.repostKind !== "repost" ? extractFirstExternalUrl(post.text) : null;
  if (externalUrl && !post.media?.length) {
    contentWrap.append(renderLinkPreviewHost(externalUrl));
  }

  if (post.contentWarning && post.repostKind !== "repost") {
    const cwBox = el("div", "post-cw-box is-collapsed");
    const cwToggle = el("button", "post-cw-toggle");
    cwToggle.type = "button";
    const cwTag = el("span", "post-cw-tag");
    cwTag.textContent = t("内容折叠");
    const cwLabel = el("span", "post-cw-label");
    cwLabel.textContent = post.contentWarning;
    const cwHint = el("span", "post-cw-hint");
    cwHint.textContent = t("点击展开");
    cwToggle.append(cwTag, cwLabel, cwHint);
    cwToggle.setAttribute("aria-expanded", "false");
    cwToggle.addEventListener("click", (event) => {
      event.stopPropagation();
      const collapsed = cwBox.classList.toggle("is-collapsed");
      cwToggle.setAttribute("aria-expanded", String(!collapsed));
      cwHint.textContent = t(collapsed ? "点击展开" : "收起");
    });
    const cwBody = el("div", "post-cw-body");
    cwBody.append(contentWrap);
    cwBox.append(cwToggle, cwBody);
    body.append(cwBox);
  } else {
    body.append(contentWrap);
  }

  const actions = el("footer", "actions");
  actions.append(
    actionButton("reply", ICONS.reply, "回帖", post.stats.replies),
    actionButton("repost", ICONS.repost, "转发", post.stats.reposts),
    actionButton("like", ICONS.heart, "喜欢", post.stats.likes),
    actionButton("save", ICONS.bookmark, "收藏", 0),
    actionButton("share", ICONS.share, "分享", 0),
  );
  if (post.viewer?.isAuthor) {
    const pin = actionButton(
      "pin",
      ICONS.pin,
      post.pinned ? "取消置顶" : "置顶到主页",
      0,
    );
    if (post.pinned) pin.classList.add("is-pinned");
    const edit = actionButton("edit", ICONS.edit, "编辑", 0);
    const remove = actionButton("delete", ICONS.trash, "删除", 0);
    remove.classList.add("is-danger");
    actions.append(pin, edit, remove);
  }
  if (post.viewer?.reposted) {
    actions
      .querySelector<HTMLElement>('[data-action="repost"]')
      ?.classList.add("is-reposted");
  }
  if (post.viewer?.liked) {
    actions
      .querySelector<HTMLElement>('[data-action="like"]')
      ?.classList.add("is-liked");
  }
  if (post.viewer?.saved) {
    actions
      .querySelector<HTMLElement>('[data-action="save"]')
      ?.classList.add("is-saved");
  }

  body.append(actions);
  article.append(avatar, body);
  return article;
}

export function statusRow(message: string): HTMLElement {
  const row = el("div", "status");
  row.textContent = t(message);
  return row;
}

let toastTimer: number | undefined;

export function showToast(message: string): void {
  let toast = document.querySelector<HTMLElement>("[data-toast]");
  if (!toast) {
    toast = el("div", "toast");
    toast.dataset.toast = "";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.append(toast);
  }
  toast.textContent = t(message);
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast?.classList.remove("is-visible");
  }, 1800);
}
