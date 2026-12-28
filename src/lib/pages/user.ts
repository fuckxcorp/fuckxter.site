import { confirmTranslated, getLocale, t } from "../i18n";
import { navigate } from "astro:transitions/client";
import {
  deletePost,
  getUserPostPage,
  setBlock,
  setFollow,
  toggleLike,
  toggleRepost,
  toggleSave,
} from "../accounts/api";
import { loadAuthorPosts, loadUserProfile } from "../feed/post-request";
import { emitLocalPostStats, subscribePostStats } from "../feed/live-stats";
import {
  getAccount,
  getCreatorAnalytics,
  hydrateSession,
  requestAuthentication,
  setPinnedPost,
  startFreeTrial,
} from "../accounts/auth";
import {
  animateFlipReorder,
  applyNameGradient,
  avatarGradient,
  el,
  isVideoMedia,
  observeInlineVideos,
  relativeTime,
  renderPost,
  setFollowButtonState,
  showToast,
  statusRow,
  syncPostPinnedUI,
  updateActionCount,
} from "../ui/dom";
import { ApiError, apiEndpoint } from "../core/http";
import { onPageReady } from "../core/page";
import { openPostShareMenu } from "../ui/share";
import { openPostRepostMenu, quotePost } from "../ui/repost";
import { mountGlassTabs } from "../ui/tab-glass";
import {
  capturePostAnchor,
  consumeBackSnapshot,
  restoreListScroll,
  saveListSnapshot,
} from "../ui/scroll-restore";
import type { Post, UserProfile } from "../core/types";
import {
  conversationPath,
  parseUserPath,
  postPath,
  userPath,
} from "../core/urls";
import { usernameKey } from "../core/validation";

const isSameHandle = (
  a: string | null | undefined,
  b: string | null | undefined,
): boolean => Boolean(a && b) && usernameKey(a!) === usernameKey(b!);

const fullTime = (iso: string) =>
  new Date(iso).toLocaleString(getLocale(), { dateStyle: "long" });

interface UserBootstrap {
  handle: string;
  profile: UserProfile;
  posts: Post[];
  nextCursor: string | null;
}

function readUserBootstrap(): UserBootstrap | null {
  const node = document.querySelector<HTMLScriptElement>(
    "script[data-user-bootstrap]",
  );
  if (!node?.textContent) return null;
  try {
    return JSON.parse(node.textContent) as UserBootstrap;
  } catch {
    return null;
  }
}

function setUserChip(card: HTMLElement, role: string, value: string): void {
  const chip = card.querySelector<HTMLElement>(
    `[data-role=user-chip-${role}]`,
  )!;
  const output = card.querySelector<HTMLElement>(`[data-role=user-${role}]`)!;
  chip.hidden = !value;
  output.textContent = value;
}

function fillUserProfile(
  card: HTMLElement,
  profile: UserProfile,
  isOwn: boolean,
): void {
  const role = <T extends Element>(name: string): T =>
    card.querySelector<T>(`[data-role=user-${name}]`)!;
  const pageRoot = card.closest<HTMLElement>("[data-user]");
  const bgLayer = pageRoot?.querySelector<HTMLElement>(
    "[data-role=profile-bg]",
  );
  const effectLayer = pageRoot?.querySelector<HTMLElement>(
    "[data-role=profile-effect]",
  );
  const avatar = role<HTMLButtonElement>("avatar");
  const avatarFallback = role<HTMLSpanElement>("avatar-fallback");
  const avatarImage = role<HTMLImageElement>("avatar-image");
  const verified = role<HTMLElement>("verified");
  const flairEl = card.querySelector<HTMLElement>("[data-role=user-flair]");
  const rssLink = card.querySelector<HTMLAnchorElement>("[data-role=user-rss]");
  const edit = role<HTMLButtonElement>("edit");
  const follow = role<HTMLButtonElement>("follow");
  const message = role<HTMLButtonElement>("message");
  const block = role<HTMLButtonElement>("block");
  const followersChip = role<HTMLAnchorElement>("chip-followers");
  const followingChip = role<HTMLAnchorElement>("chip-following");
  const deleted = Boolean(profile.deleted);

  const cosmetics = profile.verified ? (profile.cosmetics ?? null) : null;
  if (pageRoot) {
    if (cosmetics?.profileTheme && cosmetics.profileTheme !== "default") {
      pageRoot.dataset.profileTheme = cosmetics.profileTheme;
    } else {
      delete pageRoot.dataset.profileTheme;
    }
    if (cosmetics?.accentColor) {
      pageRoot.style.setProperty("--profile-accent", cosmetics.accentColor);
    } else {
      pageRoot.style.removeProperty("--profile-accent");
    }
  }
  if (effectLayer) {
    if (cosmetics?.profileEffect && cosmetics.profileEffect !== "none") {
      effectLayer.dataset.effect = cosmetics.profileEffect;
    } else {
      delete effectLayer.dataset.effect;
    }
  }
  if (bgLayer && pageRoot) {
    if (profile.verified && profile.profileBgUrl) {
      const bgSrc = profile.profileBgUrl.startsWith("/")
        ? apiEndpoint(profile.profileBgUrl)
        : profile.profileBgUrl;
      bgLayer.style.backgroundImage = `url("${bgSrc}")`;
      bgLayer.style.setProperty(
        "--profile-bg-opacity",
        String(cosmetics?.bgOpacity ?? 0.4),
      );
      bgLayer.style.setProperty(
        "--profile-bg-blur",
        `${cosmetics?.bgBlur ?? 0}px`,
      );
      pageRoot.classList.add("has-profile-bg");
    } else {
      bgLayer.style.backgroundImage = "";
      pageRoot.classList.remove("has-profile-bg");
    }
  }
  if (cosmetics?.frame && cosmetics.frame !== "none") {
    avatar.dataset.avatarFrame = cosmetics.frame;
    if (cosmetics.accentColor) {
      avatar.style.setProperty("--frame-accent", cosmetics.accentColor);
    }
  } else {
    delete avatar.dataset.avatarFrame;
  }
  if (flairEl) {
    if (cosmetics?.flair) {
      flairEl.textContent = cosmetics.flair;
      flairEl.hidden = false;
      if (cosmetics.accentColor) {
        flairEl.style.setProperty("--flair-accent", cosmetics.accentColor);
      }
    } else {
      flairEl.hidden = true;
    }
  }
  if (rssLink) {
    rssLink.href = apiEndpoint(
      `/users/${encodeURIComponent(profile.handle)}/rss.xml`,
    );
    rssLink.hidden = deleted;
  }

  avatar.disabled = false;
  avatar.dataset.handle = profile.handle;
  avatar.title = "放大头像";
  avatar.setAttribute(
    "aria-label",
    `放大 ${profile.name}（@${profile.handle}）的头像`,
  );
  avatar.setAttribute("style", avatarGradient(profile.handle));
  avatarFallback.textContent =
    [...profile.name.trim()][0]?.toLocaleUpperCase() ?? "?";
  avatarImage.src = profile.avatarUrl
    ? profile.avatarUrl.startsWith("/")
      ? apiEndpoint(profile.avatarUrl)
      : profile.avatarUrl
    : "/user.avif";
  avatarImage.alt = profile.name;

  const nameEl = role<HTMLElement>("name");
  nameEl.removeAttribute("data-i18n-ui");
  nameEl.textContent = profile.name;
  applyNameGradient(nameEl, profile.cosmetics);
  role<HTMLElement>("handle").textContent = `@${profile.handle}`;
  const presenceEl = card.querySelector<HTMLElement>(
    "[data-role=user-presence]",
  );
  const presenceText = card.querySelector<HTMLElement>(
    "[data-role=user-presence-text]",
  );
  if (presenceEl && presenceText) {
    if (
      !deleted &&
      profile.presence &&
      (profile.presence.online || profile.presence.lastActiveAt)
    ) {
      presenceEl.hidden = false;
      presenceEl.classList.toggle("is-online", profile.presence.online);
      presenceText.textContent = profile.presence.online
        ? t("当前在线")
        : `${t("最近在线")} ${relativeTime(profile.presence.lastActiveAt!)}`;
    } else {
      presenceEl.hidden = true;
      presenceEl.classList.remove("is-online");
      presenceText.textContent = "";
    }
  }
  role<HTMLElement>("bio").textContent =
    profile.bio || t("这个人很懒，什么都没有写。");
  verified.toggleAttribute("hidden", !profile.verified);
  role<HTMLElement>("deleted").toggleAttribute("hidden", !deleted);
  const canViewFollows = profile.viewer.canViewFollows !== false;
  if (canViewFollows) {
    followersChip.href = `${userPath(profile.handle)}/followers`;
    followingChip.href = `${userPath(profile.handle)}/following`;
    followersChip.removeAttribute("aria-disabled");
    followingChip.removeAttribute("aria-disabled");
    followersChip.title = "";
    followingChip.title = "";
  } else {
    followersChip.removeAttribute("href");
    followingChip.removeAttribute("href");
    followersChip.setAttribute("aria-disabled", "true");
    followingChip.setAttribute("aria-disabled", "true");
    followersChip.title = t("对方已隐藏关注与粉丝列表");
    followingChip.title = t("对方已隐藏关注与粉丝列表");
  }

  setUserChip(card, "gender", profile.gender);
  setUserChip(card, "region", profile.region);
  setUserChip(card, "birthday", profile.birthday);
  setUserChip(card, "created", fullTime(profile.createdAt));
  setUserChip(card, "posts-count", String(profile.stats.posts));
  setUserChip(card, "followers", String(profile.stats.followers));
  setUserChip(card, "following", String(profile.stats.following));

  edit.hidden = !isOwn || deleted;
  const blocked = Boolean(profile.viewer.blocked);
  follow.hidden = isOwn || blocked || deleted;
  message.hidden = isOwn || blocked || deleted;
  block.hidden = isOwn || deleted;
  block.dataset.handle = profile.handle;
  block.textContent = blocked ? "已拉黑" : "拉黑";
  block.classList.toggle("is-danger", blocked);
  message.dataset.handle = profile.handle;
  // 对方的私信权限不允许时，按钮留着但置灰，并用 title 说明原因
  const dmBlocked =
    !isOwn && !blocked && !deleted && profile.viewer.canMessage === false;
  message.disabled = dmBlocked;
  message.title = dmBlocked ? "对方设置了私信权限，暂时不能给他发私信" : "";
  if (!isOwn) {
    follow.dataset.handle = profile.handle;
    follow.dataset.following = String(profile.viewer.following);
    follow.textContent = profile.viewer.following ? "已关注" : "关注";
    follow.classList.toggle("ghost-btn", profile.viewer.following);
  }
  card.setAttribute("aria-busy", "false");
}

/**
 * 列表状态单独放一份：重新渲染只换数据，点击事件只绑一次，
 * 免得重复绑定导致一次点击跑两遍。
 */
const postList: {
  posts: Post[];
  onChange: () => void;
  reload?: () => Promise<void>;
  onBeforeNavigate?: (postId?: string) => void;
} = {
  posts: [],
  onChange: () => {},
};

function dateInputToEndIso(value: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const endOfLocalDay = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    23,
    59,
    59,
    999,
  );
  if (Number.isNaN(endOfLocalDay.getTime())) return undefined;
  return endOfLocalDay.toISOString();
}

function bindPostList(
  root: HTMLElement,
  posts: Post[],
  onChange: () => void,
  reload?: () => Promise<void>,
  append = false,
  emptyMessage = "还没有发过帖子。",
) {
  const nodes = posts.map((post) => {
    const article = renderPost(post, false);
    article.classList.add("user-post-link");
    article.tabIndex = 0;
    article.setAttribute("role", "link");
    article.setAttribute("aria-label", "打开这条帖子");
    return article;
  });
  if (append) {
    postList.posts.push(...posts);
    root.append(...nodes);
  } else {
    postList.posts = posts;
    root.replaceChildren(
      ...(posts.length === 0 ? [statusRow(emptyMessage)] : nodes),
    );
  }
  postList.onChange = onChange;
  if (reload) postList.reload = reload;

  if (root.dataset.postListBound === "true") return;
  root.dataset.postListBound = "true";

  root.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;

    if (
      target.closest(
        ".inline-link, .post-repost-label, .media-list, .media-carousel",
      )
    )
      return;

    const avatarLink = target.closest<HTMLElement>(".avatar-link");
    if (avatarLink?.dataset.handle) {
      event.preventDefault();
      navigate(userPath(avatarLink.dataset.handle));
      return;
    }

    const followButton = target.closest<HTMLButtonElement>(".follow-btn");
    if (followButton?.dataset.handle) {
      if (!getAccount()) {
        requestAuthentication();
        return;
      }
      followButton.disabled = true;
      const following = followButton.dataset.following !== "true";
      try {
        const result = await setFollow(followButton.dataset.handle, following);
        setFollowButtonState(followButton, result.following);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          requestAuthentication();
        }
      } finally {
        followButton.disabled = false;
      }
      return;
    }

    const btn = target.closest<HTMLButtonElement>(".action");
    const article = (btn ?? target).closest<HTMLElement>(".post");
    const id = article?.dataset.postId;
    const post = postList.posts.find((p) => p.id === id);
    if (!post) return;

    if (!btn) {
      if (target.closest("a, button, input, textarea")) return;
      postList.onBeforeNavigate?.(post.id);
      navigate(postPath(post));
      return;
    }
    const action = btn.dataset.action;

    if (action === "edit" && post.viewer?.isAuthor) {
      void navigate(`/edit?post=${encodeURIComponent(postPath(post))}`);
      return;
    }

    if (action === "save") {
      const willSave = !btn.classList.contains("is-saved");
      btn.classList.toggle("is-saved", willSave);
      try {
        await toggleSave(post, willSave);
      } catch {
        btn.classList.toggle("is-saved", !willSave);
      }
      return;
    }

    if (action === "delete") {
      if (!confirmTranslated("确定删除这条帖子吗？")) return;
      btn.disabled = true;
      try {
        await deletePost(post.id);
        const index = postList.posts.indexOf(post);
        if (index !== -1) postList.posts.splice(index, 1);
        article?.remove();
        const userCard = document.querySelector<HTMLElement>(
          "[data-role=user-card]",
        );
        if (userCard) {
          setUserChip(userCard, "posts-count", String(postList.posts.length));
        }
        if (postList.posts.length === 0) {
          root.replaceChildren(statusRow("还没有发过帖子。"));
        }
        showToast("帖子已删除");
        // 再按服务端结果刷一遍列表，避免本地状态和实际内容不一致
        await postList.reload?.();
      } catch (error) {
        btn.disabled = false;
        showToast(error instanceof Error ? error.message : "删除失败");
      }
      return;
    }

    if (action === "pin") {
      if (!post.viewer?.isAuthor) return;
      btn.disabled = true;
      const nextPin = post.pinned ? null : post.id;
      try {
        await setPinnedPost(nextPin);
        for (const item of postList.posts) {
          item.pinned = item.id === nextPin;
        }
        const cards = [...root.querySelectorAll<HTMLElement>(":scope > .post")];
        animateFlipReorder(
          cards,
          () => {
            for (const cardNode of cards) {
              const isNowPinned = cardNode.dataset.postId === nextPin;
              syncPostPinnedUI(cardNode, isNowPinned, cardNode === article);
            }
            const byId = new Map(postList.posts.map((p) => [p.id, p]));
            const sorted = [...cards].sort((a, b) => {
              const pa = byId.get(a.dataset.postId ?? "");
              const pb = byId.get(b.dataset.postId ?? "");
              if (Boolean(pa?.pinned) !== Boolean(pb?.pinned)) {
                return pa?.pinned ? -1 : 1;
              }
              return (pb?.createdAt ?? "").localeCompare(pa?.createdAt ?? "");
            });
            const frag = document.createDocumentFragment();
            for (const cardNode of sorted) frag.append(cardNode);
            root.append(frag);
          },
          article,
        );
        showToast(nextPin ? "已置顶到主页 ✓" : "已取消置顶");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "置顶失败");
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === "reply") {
      if (!getAccount()) {
        requestAuthentication();
        return;
      }
      postList.onBeforeNavigate?.(post.id);
      navigate(`${postPath(post)}#reply`);
      return;
    }

    if (action === "like" || action === "repost") {
      if (!getAccount()) {
        requestAuthentication();
        return;
      }
      if (action === "repost") {
        const choice = await openPostRepostMenu(
          btn,
          btn.classList.contains("is-reposted"),
        );
        if (choice === "cancelled") return;
        if (choice === "quote") {
          if (await quotePost(post)) await postList.reload?.();
          return;
        }
      }
      const cls = action === "like" ? "is-liked" : "is-reposted";
      const willActive = !btn.classList.contains(cls);
      const prevCount = Number(btn.dataset.count ?? "0");
      btn.classList.toggle(cls, willActive);
      updateActionCount(
        btn,
        Math.max(0, prevCount + (willActive ? 1 : -1)),
        true,
      );
      try {
        let count: number;
        if (action === "like") {
          ({ likes: count } = await toggleLike(post.id, willActive));
          post.stats.likes = count;
        } else {
          ({ reposts: count } = await toggleRepost(post.id, willActive));
          post.stats.reposts = count;
        }
        updateActionCount(btn, count, true);
        btn.classList.toggle(cls, willActive);
        emitLocalPostStats({
          postId: post.id,
          likes: post.stats.likes,
          replies: post.stats.replies,
          reposts: post.stats.reposts,
        });
        postList.onChange();
        if (action === "repost") await postList.reload?.();
      } catch {
        btn.classList.toggle(cls, !willActive);
        updateActionCount(btn, prevCount, true);
      }
      return;
    }

    if (action === "share") {
      const result = await openPostShareMenu(btn, post);
      if (result === "copied") showToast("链接已复制");
      if (result === "shared") showToast("已分享");
      if (result === "failed") showToast("分享失败");
    }
  });

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (
      (event.target as HTMLElement).closest(
        "button, a, input, textarea, select",
      )
    )
      return;
    const article = (event.target as HTMLElement).closest<HTMLElement>(
      ".user-post-link",
    );
    const id = article?.dataset.postId;
    const post = postList.posts.find((item) => item.id === id);
    if (!post) return;
    event.preventDefault();
    navigate(postPath(post));
  });
}

const mount = async () => {
  const container = document.querySelector<HTMLElement>("[data-user]");
  if (!container) return;
  if (container.dataset.userMounted === "true") return;
  container.dataset.userMounted = "true";
  const cachedAccount = getAccount();
  const bootstrap = cachedAccount ? null : readUserBootstrap();
  const sessionPromise = hydrateSession().then(() => getAccount());

  container
    .querySelector<HTMLButtonElement>("[data-role=back]")!
    .addEventListener("click", () =>
      history.length > 1 ? history.back() : (location.href = "/"),
    );

  const card = container.querySelector<HTMLElement>("[data-role=user-card]")!;
  const avatar = card.querySelector<HTMLButtonElement>(
    "[data-role=user-avatar]",
  )!;
  const avatarImage = card.querySelector<HTMLImageElement>(
    "[data-role=user-avatar-image]",
  )!;
  const avatarDialog = document.querySelector<HTMLDialogElement>(
    "[data-avatar-dialog]",
  )!;
  const enlargedAvatar = avatarDialog.querySelector<HTMLImageElement>("img")!;
  const showAvatarDialog = () => {
    enlargedAvatar.src = avatarImage.currentSrc || avatarImage.src;
    enlargedAvatar.alt = avatarImage.alt;
    avatarDialog.showModal();
  };
  avatar.addEventListener("click", showAvatarDialog);
  avatarDialog
    .querySelector("button")!
    .addEventListener("click", () => avatarDialog.close());
  avatarDialog.addEventListener("click", (event) => {
    if (event.target === avatarDialog) avatarDialog.close();
  });
  enlargedAvatar.addEventListener("error", () => {
    avatarDialog.close();
    showToast("头像加载失败，请重试");
  });
  document.addEventListener("astro:before-swap", () => avatarDialog.close(), {
    once: true,
  });
  const userStatus = container.querySelector<HTMLElement>(
    "[data-role=user-status]",
  )!;
  const postsRoot = container.querySelector<HTMLElement>(
    "[data-role=user-posts]",
  )!;
  const more = container.querySelector<HTMLButtonElement>(
    "[data-role=user-post-more]",
  )!;
  let reloadPosts = async (): Promise<void> => {};
  let loadMore = async (): Promise<void> => {};
  more.addEventListener("click", () => void loadMore());
  const postObserver = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) void loadMore();
  });
  postObserver.observe(more);
  observeInlineVideos(postsRoot);
  const unsubscribeUserStats = subscribePostStats(
    (update) => {
      for (const item of postList.posts) {
        if (item.id === update.postId) {
          item.stats.likes = update.likes;
          item.stats.replies = update.replies;
          item.stats.reposts = update.reposts;
        }
      }
      for (const node of postsRoot.querySelectorAll<HTMLElement>(
        `.post[data-post-id="${CSS.escape(update.postId)}"]`,
      )) {
        updateActionCount(
          node.querySelector<HTMLElement>('[data-action="reply"]'),
          update.replies,
          true,
        );
        updateActionCount(
          node.querySelector<HTMLElement>('[data-action="repost"]'),
          update.reposts,
          true,
        );
        updateActionCount(
          node.querySelector<HTMLElement>('[data-action="like"]'),
          update.likes,
          true,
        );
      }
    },
    () => postList.posts.map((p) => p.id).slice(0, 50),
  );
  document.addEventListener(
    "astro:before-swap",
    () => {
      postObserver.disconnect();
      unsubscribeUserStats();
    },
    { once: true },
  );
  const bannerHost = container.querySelector<HTMLElement>(
    "[data-role=user-banner]",
  )!;
  const bannerCard = container.querySelector<HTMLElement>(
    "[data-role=user-banner-card]",
  )!;
  const bannerImage = container.querySelector<HTMLImageElement>(
    "[data-role=user-banner-image]",
  )!;
  const edit = container.querySelector<HTMLButtonElement>(
    "[data-role=user-edit]",
  )!;
  const follow = container.querySelector<HTMLButtonElement>(
    "[data-role=user-follow]",
  )!;
  const message = container.querySelector<HTMLButtonElement>(
    "[data-role=user-message]",
  )!;
  const block = container.querySelector<HTMLButtonElement>(
    "[data-role=user-block]",
  )!;
  edit.addEventListener("click", () => navigate("/settings/profile"));
  block.addEventListener("click", async () => {
    const handle = block.dataset.handle;
    if (!handle || !currentProfile) return;
    if (!getAccount()) {
      requestAuthentication();
      return;
    }
    const willBlock = !currentProfile.viewer.blocked;
    block.disabled = true;
    try {
      await setBlock(handle, willBlock);
      currentProfile.viewer.blocked = willBlock;
      fillUserProfile(card, currentProfile, false);
      await reloadPosts();
      showToast(willBlock ? "已拉黑" : "已取消拉黑");
    } catch {
      showToast("操作失败，请重试");
    } finally {
      block.disabled = false;
    }
  });
  message.addEventListener("click", () => {
    if (!message.dataset.handle) return;
    if (!getAccount()) {
      requestAuthentication();
      return;
    }
    navigate(conversationPath(message.dataset.handle));
  });
  follow.addEventListener("click", async () => {
    if (!follow.dataset.handle) return;
    if (!getAccount()) {
      requestAuthentication();
      return;
    }
    follow.disabled = true;
    const next = follow.dataset.following !== "true";
    try {
      const result = await setFollow(follow.dataset.handle, next);
      follow.dataset.following = String(result.following);
      follow.textContent = result.following ? "已关注" : "关注";
      follow.classList.toggle("ghost-btn", result.following);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        requestAuthentication();
      }
    } finally {
      follow.disabled = false;
    }
  });
  bannerImage.addEventListener(
    "load",
    () => bannerCard.classList.add("is-media-ready"),
    { once: true },
  );
  bannerImage.addEventListener(
    "error",
    () => {
      bannerHost.hidden = true;
    },
    { once: true },
  );

  const pathHandle = parseUserPath(location.pathname);
  const handlePromise = (
    pathHandle
      ? Promise.resolve(pathHandle)
      : sessionPromise.then((account) => account?.profile.handle ?? "")
  ).then((value) => value.replace(/^@/, "").toLowerCase());
  let currentProfile: UserProfile | null = null;

  void handlePromise
    .then((handle) => {
      if (!handle) {
        navigate("/");
        return;
      }

      let syncAnalyticsTabVisibility = (_own: boolean) => {};

      const bootstrapMatches =
        bootstrap?.handle.toLowerCase() === handle.toLowerCase();
      const initial = bootstrapMatches ? bootstrap!.profile : null;
      void (initial ? Promise.resolve(initial) : loadUserProfile(handle))
        .then((profile) => {
          currentProfile = profile;
          const isOwn = isSameHandle(
            getAccount()?.profile.handle,
            profile.handle,
          );
          document.title = `@${handle} | FXTeR`;
          userStatus.hidden = true;
          card.hidden = false;
          fillUserProfile(card, profile, isOwn);
          syncAnalyticsTabVisibility(isOwn);
          if (profile.headerUrl) {
            bannerCard.classList.remove("is-media-ready");
            bannerCard.classList.add("is-media-loading");
            bannerImage.src = profile.headerUrl.startsWith("/")
              ? apiEndpoint(profile.headerUrl)
              : profile.headerUrl;
            bannerImage.alt = `${profile.name} 的主页头图`;
            bannerHost.hidden = false;
            if (bannerImage.complete) {
              bannerCard.classList.add("is-media-ready");
            }
          } else {
            bannerImage.removeAttribute("src");
            bannerHost.hidden = true;
          }
        })
        .catch((error: unknown) => {
          bannerHost.hidden = true;
          card.setAttribute("aria-busy", "false");
          userStatus.hidden = false;
          userStatus.textContent =
            error instanceof Error ? error.message : "用户加载失败。";
        });

      const searchForm = container.querySelector<HTMLFormElement>(
        "[data-role=user-search-form]",
      );
      const searchInput = container.querySelector<HTMLInputElement>(
        "[data-role=user-post-search]",
      );
      const searchClear = container.querySelector<HTMLButtonElement>(
        "[data-role=user-search-clear]",
      );
      const dateInput = container.querySelector<HTMLInputElement>(
        "[data-role=user-post-date]",
      );
      const filterBar = container.querySelector<HTMLElement>(
        "[data-role=user-filter-bar]",
      );
      const filterSummary = container.querySelector<HTMLElement>(
        "[data-role=user-filter-summary]",
      );
      const filterReset = container.querySelector<HTMLButtonElement>(
        "[data-role=user-filter-reset]",
      );

      const todayLocal = () => {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, "0");
        const d = String(now.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      };
      if (dateInput) dateInput.max = todayLocal();

      const params = new URLSearchParams(location.search);
      const tabsNav = container.querySelector<HTMLElement>(
        "[data-role=user-tabs]",
      );
      const userTabs = [
        ...container.querySelectorAll<HTMLButtonElement>("[data-user-tab]"),
      ];
      const analyticsTabBtn = container.querySelector<HTMLButtonElement>(
        "[data-user-tab=analytics]",
      );
      syncAnalyticsTabVisibility = (own: boolean) => {
        if (!analyticsTabBtn) return;
        analyticsTabBtn.hidden = !own;
        if (!own && activeTab === "analytics") {
          activeTab = "posts";
          syncTabUi();
        }
      };
      const toolsBar = container.querySelector<HTMLElement>(
        "[data-role=user-tools]",
      );
      const rawTab = params.get("tab");
      let activeTab: "posts" | "media" | "likes" | "analytics" =
        rawTab === "media" || rawTab === "likes" || rawTab === "analytics"
          ? rawTab
          : "posts";
      let activeQuery = params.get("q")?.trim() ?? "";
      let activeDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "")
        ? params.get("date")!
        : "";
      if (searchInput) searchInput.value = activeQuery;
      if (dateInput) dateInput.value = activeDate;

      const syncTabUi = () => {
        for (const btn of userTabs) {
          btn.classList.toggle("is-active", btn.dataset.userTab === activeTab);
        }
        if (toolsBar) {
          toolsBar.hidden = activeTab === "likes" || activeTab === "analytics";
        }
        if (filterBar && (activeTab === "likes" || activeTab === "analytics")) {
          filterBar.hidden = true;
        }
      };
      syncAnalyticsTabVisibility(
        isSameHandle(
          getAccount()?.profile.handle,
          currentProfile?.handle ?? handle,
        ),
      );
      syncTabUi();
      if (tabsNav) mountGlassTabs(tabsNav);
      void sessionPromise.then((acc) => {
        syncAnalyticsTabVisibility(
          isSameHandle(acc?.profile.handle, currentProfile?.handle ?? handle),
        );
      });
      const onAccountChange = () => {
        const own = isSameHandle(
          getAccount()?.profile.handle,
          currentProfile?.handle ?? handle,
        );
        syncAnalyticsTabVisibility(own);
        if (currentProfile) fillUserProfile(card, currentProfile, own);
      };
      document.addEventListener("fuckxter:account-change", onAccountChange);
      document.addEventListener(
        "astro:before-swap",
        () => {
          document.removeEventListener(
            "fuckxter:account-change",
            onAccountChange,
          );
        },
        { once: true },
      );

      const renderMediaGallery = (
        posts: Post[],
        append: boolean,
        emptyMsg: string,
      ) => {
        let gallery = postsRoot.querySelector<HTMLElement>(
          ".user-media-gallery",
        );
        if (!append || !gallery) {
          gallery = el("div", "user-media-gallery");
          postsRoot.replaceChildren(gallery);
        }
        const tiles: HTMLElement[] = [];
        for (const post of posts) {
          for (const item of post.media ?? []) {
            const tile = el("a", "user-media-tile");
            tile.href = postPath(post);
            const url = item.url.startsWith("/")
              ? apiEndpoint(item.url)
              : item.url;
            if (isVideoMedia(item)) {
              const video = document.createElement("video");
              video.src = url;
              video.muted = true;
              video.playsInline = true;
              video.preload = "metadata";
              tile.append(video);
              const badge = el("span", "user-media-badge");
              badge.textContent = "VIDEO";
              tile.append(badge);
            } else {
              const img = document.createElement("img");
              img.src =
                item.contentType === "image/gif"
                  ? url
                  : `${url}${url.includes("?") ? "&" : "?"}preview=640`;
              img.alt = item.alt || post.text.slice(0, 60);
              img.loading = "lazy";
              img.decoding = "async";
              tile.append(img);
              if (item.contentType === "image/gif") {
                const badge = el("span", "user-media-badge");
                badge.textContent = "GIF";
                tile.append(badge);
              }
            }
            tiles.push(tile);
          }
        }
        if (!append && tiles.length === 0) {
          postsRoot.replaceChildren(statusRow(emptyMsg));
        } else {
          gallery.append(...tiles);
        }
      };

      const syncFilterUrl = () => {
        const nextUrl = new URL(location.href);
        if (activeTab !== "posts") nextUrl.searchParams.set("tab", activeTab);
        else nextUrl.searchParams.delete("tab");
        if (activeQuery) nextUrl.searchParams.set("q", activeQuery);
        else nextUrl.searchParams.delete("q");
        if (activeDate) nextUrl.searchParams.set("date", activeDate);
        else nextUrl.searchParams.delete("date");
        history.replaceState(
          history.state,
          "",
          `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`,
        );
      };

      const syncFilterUi = (count?: number) => {
        if (searchClear) searchClear.hidden = !searchInput?.value;
        const hasFilter = Boolean(activeQuery || activeDate);
        if (filterBar) filterBar.hidden = !hasFilter;
        if (!hasFilter || !filterSummary) return;
        const parts: string[] = [];
        if (activeQuery) parts.push(t(`搜索「${activeQuery}」`));
        if (activeDate) parts.push(t(`${activeDate} 及更早`));
        if (typeof count === "number") {
          parts.push(t(`当前显示 ${count} 条`));
        }
        filterSummary.textContent = parts.join(" · ");
      };

      const backSnapshot = consumeBackSnapshot();
      let savedForLeave = false;
      let cursor: string | null = null;
      let loadingPosts = false;
      let requestSeq = 0;

      const rememberUserPosition = (postId?: string) => {
        if (!postList.posts.length) return;
        savedForLeave = true;
        saveListSnapshot({
          ...capturePostAnchor(postsRoot, postId),
          posts: [...postList.posts],
          nextCursor: cursor,
          done: !cursor,
        });
      };
      postList.onBeforeNavigate = rememberUserPosition;
      document.addEventListener(
        "astro:before-swap",
        () => {
          if (!savedForLeave) rememberUserPosition();
        },
        { once: true },
      );

      let initialPage =
        bootstrapMatches && activeTab === "posts" && !activeQuery && !activeDate
          ? {
              posts: bootstrap!.posts,
              nextCursor: bootstrap!.nextCursor,
            }
          : null;

      const currentFilterOptions = () => {
        const q = activeQuery || undefined;
        const before = activeDate ? dateInputToEndIso(activeDate) : undefined;
        const tab =
          activeTab === "media" || activeTab === "likes"
            ? activeTab
            : undefined;
        return q || before || tab ? { q, before, tab } : undefined;
      };

      const emptyLabel = () => {
        if (activeTab === "media") return "还没有发布过图片或视频。";
        if (activeTab === "likes") return "还没有公开喜欢的帖子。";
        if (activeQuery && activeDate)
          return "该日期及之前没有找到匹配的帖子。";
        if (activeQuery) return "没有找到包含该关键词的帖子。";
        if (activeDate) return "该日期及之前没有帖子。";
        return "还没有发过帖子。";
      };

      let activeAnimations: Animation[] = [];
      const clearListMotion = (keepSwitching = false) => {
        for (const anim of activeAnimations) anim.cancel();
        activeAnimations = [];
        postsRoot.classList.remove("is-entering-prep");
        if (!keepSwitching) postsRoot.classList.remove("is-switching");
      };

      const nextFrame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });

      const listMotionNodes = (): HTMLElement[] => [
        ...postsRoot.querySelectorAll<HTMLElement>(
          ":scope > .post, :scope > .status, :scope > .user-analytics-panel, :scope > .user-media-gallery > .user-media-tile",
        ),
      ];

      const animateListItems = async (
        entering: boolean,
        seq: number,
      ): Promise<void> => {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
          postsRoot.classList.remove("is-entering-prep", "is-switching");
          return;
        }
        if (entering && postsRoot.classList.contains("is-entering-prep")) {
          await nextFrame();
          if (seq !== requestSeq || !postsRoot.isConnected) return;
        }
        const visible = listMotionNodes()
          .map((node) => ({ node, rect: node.getBoundingClientRect() }))
          .filter(
            ({ rect }) => rect.bottom > 0 && rect.top < window.innerHeight,
          )
          .sort(
            (a, b) =>
              a.rect.top +
              a.rect.left * 0.45 -
              (b.rect.top + b.rect.left * 0.45),
          );
        const step = Math.min(34, 150 / Math.max(1, visible.length - 1));
        const states = entering
          ? visible.map(({ node }) => ({
              node,
              opacity: 0,
              transform: "translate3d(-10px, -8px, 0) scale(0.98)",
            }))
          : visible.map(({ node }) => {
              const style = getComputedStyle(node);
              return {
                node,
                opacity: Number(style.opacity),
                transform:
                  style.transform === "none"
                    ? "translate3d(0, 0, 0) scale(1)"
                    : style.transform,
              };
            });
        for (const anim of activeAnimations) anim.cancel();
        const animations = states.map(({ node, opacity, transform }, index) =>
          node.animate(
            [
              { opacity, transform },
              {
                opacity: entering ? 1 : 0,
                transform: entering
                  ? "translate3d(0, 0, 0) scale(1)"
                  : "translate3d(8px, 6px, 0) scale(0.98)",
              },
            ],
            {
              duration: entering ? 360 : 170,
              delay: index * step,
              easing: entering
                ? "cubic-bezier(0.22, 1, 0.36, 1)"
                : "cubic-bezier(0.4, 0, 0.6, 1)",
              fill: "both",
            },
          ),
        );
        postsRoot.classList.remove("is-entering-prep");
        activeAnimations = animations;
        await Promise.allSettled(animations.map((anim) => anim.finished));
        if (seq === requestSeq && entering) {
          for (const anim of animations) anim.cancel();
          if (activeAnimations === animations) activeAnimations = [];
          postsRoot.classList.remove("is-switching");
        }
      };

      const renderAnalyticsPanel = async (
        seq: number,
        transition: boolean,
      ): Promise<void> => {
        const account = await sessionPromise;
        if (seq !== requestSeq) return;
        const own =
          account?.profile.handle === (currentProfile?.handle ?? handle);
        if (!own) {
          postsRoot.replaceChildren(statusRow("仅账号本人可查看创作者数据。"));
          if (transition) await animateListItems(true, seq);
          return;
        }
        if (!account?.verified) {
          const panel = el("section", "user-analytics-panel is-locked");
          const title = el("h3");
          title.textContent = t("创作者数据仪表板");
          const desc = el("p", "user-analytics-desc");
          desc.textContent = t(
            "开通蓝勾认证或免费开启 7 天完整试用，即可在这里实时查看总浏览量、互动率、近 14 天浏览趋势图与热门帖子 Top 5。",
          );
          const actions = el("div", "user-analytics-actions");
          if (account?.trialEligible) {
            const trialBtn = el("button", "primary-btn");
            trialBtn.type = "button";
            trialBtn.textContent = t("免费开启 7 天试用解锁");
            trialBtn.addEventListener("click", async () => {
              trialBtn.disabled = true;
              trialBtn.textContent = t("正在开启试用…");
              try {
                await startFreeTrial();
                await hydrateSession(true);
                showToast("已开启 7 天完整认证试用 ✓");
                await reloadPostsWithMotion(true);
              } catch (error) {
                showToast(
                  error instanceof Error ? error.message : "开启试用失败",
                );
                trialBtn.disabled = false;
                trialBtn.textContent = t("免费开启 7 天试用解锁");
              }
            });
            actions.append(trialBtn);
          }
          const learnLink = el("a", "ghost-btn");
          learnLink.href = "/verified";
          learnLink.textContent = t("查看认证特权与兑换 ↗");
          actions.append(learnLink);
          panel.append(title, desc, actions);
          postsRoot.replaceChildren(panel);
          if (transition) await animateListItems(true, seq);
          return;
        }

        const data = await getCreatorAnalytics();
        if (seq !== requestSeq) return;
        const panel = el("section", "user-analytics-panel");
        const head = el("div", "user-analytics-head");
        const titleWrap = el("div");
        const title = el("h3");
        title.textContent = t("创作者数据仪表板");
        const sub = el("p", "user-analytics-desc");
        sub.textContent = t("近 14 天内容浏览趋势、互动转化与热门帖子排行");
        titleWrap.append(title, sub);
        const refreshBtn = el("button", "ghost-btn");
        refreshBtn.type = "button";
        refreshBtn.textContent = t("刷新数据");
        refreshBtn.addEventListener(
          "click",
          () => void reloadPostsWithMotion(false),
        );
        head.append(titleWrap, refreshBtn);

        const kpis = el("div", "user-analytics-kpis");
        const interactions =
          data.totals.likes + data.totals.replies + data.totals.reposts;
        const kpiDefs: [string, string][] = [
          [t("总浏览量"), data.totals.views.toLocaleString()],
          [t("总获赞"), data.totals.likes.toLocaleString()],
          [t("总互动"), interactions.toLocaleString()],
          [t("互动率"), `${data.totals.engagementRate}%`],
        ];
        for (const [label, value] of kpiDefs) {
          const box = el("div", "user-analytics-kpi");
          const s = el("span");
          s.textContent = label;
          const strong = el("strong");
          strong.textContent = value;
          box.append(s, strong);
          kpis.append(box);
        }

        const chartWrap = el("div", "user-analytics-block");
        const chartLabel = el("span", "user-analytics-label");
        chartLabel.textContent = t("近 14 天内容浏览趋势");
        const chart = el("div", "user-analytics-chart");
        const maxViews = Math.max(1, ...data.series.map((d) => d.views));
        for (const day of data.series) {
          const col = el("div", "user-analytics-bar-col");
          col.title = `${day.date} · ${day.views} 浏览 · ${day.interactions} 互动 · ${day.posts} 帖`;
          const bar = el("div", "user-analytics-bar");
          const pct =
            day.views > 0
              ? Math.max(8, Math.round((day.views / maxViews) * 100))
              : 4;
          bar.style.height = `${pct}%`;
          if (day.views === 0) bar.style.opacity = "0.18";
          const dayLabel = el("span", "user-analytics-bar-day");
          dayLabel.textContent = day.date.slice(8);
          col.append(bar, dayLabel);
          chart.append(col);
        }
        chartWrap.append(chartLabel, chart);

        const topWrap = el("div", "user-analytics-block");
        const topLabel = el("span", "user-analytics-label");
        topLabel.textContent = t("热门帖子排行 Top 5");
        const topList = el("div", "user-analytics-top-list");
        if (!data.topPosts.length) {
          topList.append(statusRow("还没有帖子数据，发布帖子后会在这里统计。"));
        } else {
          for (const item of data.topPosts) {
            const link = el("a", "user-analytics-top-item");
            link.href = `/post/${encodeURIComponent(item.handle)}/${encodeURIComponent(item.slug)}`;
            const text = el("span", "user-analytics-top-text");
            text.textContent = item.text || t("（无正文帖子）");
            const stats = el("span", "user-analytics-top-stats");
            stats.textContent = `${item.views} 浏览 · ${item.likes} 赞 · ${item.replies} 评`;
            link.append(text, stats);
            topList.append(link);
          }
        }
        topWrap.append(topLabel, topList);

        panel.append(head, kpis, chartWrap, topWrap);
        postsRoot.replaceChildren(panel);
        if (transition) await animateListItems(true, seq);
      };

      const reloadPostsWithMotion = async (
        transition = false,
      ): Promise<void> => {
        const seq = ++requestSeq;
        const options = currentFilterOptions();
        syncFilterUi();
        if (activeTab === "analytics") {
          if (transition) {
            postsRoot.classList.add("is-switching");
            await animateListItems(false, seq);
            if (seq !== requestSeq) return;
            clearListMotion(true);
            postsRoot.classList.add("is-entering-prep");
          } else {
            clearListMotion(false);
          }
          cursor = null;
          more.hidden = true;
          try {
            await renderAnalyticsPanel(seq, transition);
          } catch (error: unknown) {
            if (seq !== requestSeq) return;
            clearListMotion(false);
            postsRoot.replaceChildren(
              statusRow(
                error instanceof Error ? error.message : "数据加载失败。",
              ),
            );
          }
          return;
        }
        if (
          activeTab === "likes" &&
          currentProfile &&
          currentProfile.viewer.canViewLikes === false
        ) {
          if (transition) {
            postsRoot.classList.add("is-switching");
            await animateListItems(false, seq);
            if (seq !== requestSeq) return;
            clearListMotion(true);
            postsRoot.classList.add("is-entering-prep");
          }
          cursor = null;
          more.hidden = true;
          postsRoot.replaceChildren(statusRow("对方已将喜欢列表设为私密。"));
          if (transition) await animateListItems(true, seq);
          return;
        }
        try {
          const pagePromise =
            initialPage && !options
              ? Promise.resolve(initialPage)
              : options
                ? getUserPostPage(handle, null, options)
                : loadAuthorPosts(handle);
          if (transition) {
            postsRoot.classList.add("is-switching");
            await animateListItems(false, seq);
            if (seq !== requestSeq) return;
          }
          const page = await pagePromise;
          initialPage = null;
          if (seq !== requestSeq) return;
          cursor = page.nextCursor;
          if (transition) {
            clearListMotion(true);
            postsRoot.classList.add("is-entering-prep");
          } else {
            clearListMotion(false);
          }
          if (activeTab === "media") {
            postList.posts = page.posts;
            renderMediaGallery(page.posts, false, emptyLabel());
          } else {
            bindPostList(
              postsRoot,
              page.posts,
              () => {},
              reloadPosts,
              false,
              emptyLabel(),
            );
          }
          more.hidden = !cursor;
          syncFilterUi(page.posts.length);
          if (transition) {
            await animateListItems(true, seq);
          }
        } catch (error: unknown) {
          if (seq !== requestSeq) return;
          clearListMotion(false);
          postsRoot.replaceChildren(
            statusRow(
              error instanceof Error ? error.message : "帖子加载失败。",
            ),
          );
        }
      };

      reloadPosts = () => reloadPostsWithMotion(false);

      for (const btn of userTabs) {
        btn.addEventListener("click", () => {
          const next = btn.dataset.userTab as
            "posts" | "media" | "likes" | "analytics";
          if (!next || next === activeTab) return;
          activeTab = next;
          syncTabUi();
          syncFilterUrl();
          void reloadPostsWithMotion(true);
        });
      }
      loadMore = async (): Promise<void> => {
        if (!cursor || loadingPosts) return;
        const seq = requestSeq;
        loadingPosts = true;
        more.disabled = true;
        more.textContent = t("加载中…");
        try {
          const page = await getUserPostPage(
            handle,
            cursor,
            currentFilterOptions(),
          );
          if (seq !== requestSeq) return;
          cursor = page.nextCursor;
          if (activeTab === "media") {
            postList.posts.push(...page.posts);
            renderMediaGallery(page.posts, true, emptyLabel());
          } else {
            bindPostList(postsRoot, page.posts, () => {}, reloadPosts, true);
          }
          more.hidden = !cursor;
          syncFilterUi(postList.posts.length);
        } catch {
          more.hidden = false;
          showToast("加载更多帖子失败");
        } finally {
          loadingPosts = false;
          more.disabled = false;
          more.textContent = t("加载更多");
        }
      };

      let searchTimer = 0;
      const applyFilter = (scrollToList = false) => {
        window.clearTimeout(searchTimer);
        activeQuery = searchInput?.value.trim() ?? "";
        activeDate = dateInput?.value ?? "";
        syncFilterUrl();
        void reloadPosts();
        if (scrollToList) {
          postsRoot.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      };

      searchForm?.addEventListener("submit", (event) => {
        event.preventDefault();
        applyFilter(true);
      });
      searchInput?.addEventListener("input", () => {
        if (searchClear) searchClear.hidden = !searchInput.value;
        window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => applyFilter(false), 260);
      });
      searchClear?.addEventListener("click", () => {
        if (searchInput) {
          searchInput.value = "";
          searchInput.focus();
        }
        applyFilter(false);
      });
      dateInput?.addEventListener("change", () => {
        applyFilter(true);
      });
      filterReset?.addEventListener("click", () => {
        if (searchInput) searchInput.value = "";
        if (dateInput) dateInput.value = "";
        applyFilter(false);
      });
      document.addEventListener(
        "astro:before-swap",
        () => window.clearTimeout(searchTimer),
        { once: true },
      );

      syncFilterUi();
      if (backSnapshot?.posts?.length) {
        cursor = backSnapshot.nextCursor ?? null;
        bindPostList(
          postsRoot,
          backSnapshot.posts,
          () => {},
          reloadPosts,
          false,
          emptyLabel(),
        );
        more.hidden = !cursor;
        syncFilterUi(backSnapshot.posts.length);
        restoreListScroll(postsRoot, backSnapshot);
      } else {
        void reloadPosts().then(() => {
          if (backSnapshot && postsRoot.isConnected) {
            restoreListScroll(postsRoot, backSnapshot);
          }
        });
      }
    })
    .catch((error: unknown) => {
      bannerHost.hidden = true;
      card.setAttribute("aria-busy", "false");
      userStatus.hidden = false;
      userStatus.textContent =
        error instanceof Error ? error.message : "用户加载失败。";
    });

  void sessionPromise.then((account) => {
    if (!currentProfile) return;
    fillUserProfile(
      card,
      currentProfile,
      isSameHandle(account?.profile.handle, currentProfile.handle),
    );
  });
};

onPageReady(() => {
  void mount();
});
