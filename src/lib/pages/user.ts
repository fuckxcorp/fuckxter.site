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
  hydrateSession,
  requestAuthentication,
} from "../accounts/auth";
import {
  avatarGradient,
  observeInlineVideos,
  renderPost,
  setFollowButtonState,
  showToast,
  statusRow,
  updateActionCount,
} from "../ui/dom";
import { ApiError, apiEndpoint } from "../core/http";
import { onPageReady } from "../core/page";
import { openPostShareMenu } from "../ui/share";
import { openPostRepostMenu, quotePost } from "../ui/repost";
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
  const avatar = role<HTMLButtonElement>("avatar");
  const avatarFallback = role<HTMLSpanElement>("avatar-fallback");
  const avatarImage = role<HTMLImageElement>("avatar-image");
  const verified = role<HTMLElement>("verified");
  const edit = role<HTMLButtonElement>("edit");
  const follow = role<HTMLButtonElement>("follow");
  const message = role<HTMLButtonElement>("message");
  const block = role<HTMLButtonElement>("block");
  const followersChip = role<HTMLAnchorElement>("chip-followers");
  const followingChip = role<HTMLAnchorElement>("chip-following");
  const deleted = Boolean(profile.deleted);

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

  role<HTMLElement>("name").removeAttribute("data-i18n-ui");
  role<HTMLElement>("name").textContent = profile.name;
  role<HTMLElement>("handle").textContent = `@${profile.handle}`;
  role<HTMLElement>("bio").textContent =
    profile.bio || t("这个人很懒，什么都没有写。");
  verified.toggleAttribute("hidden", !profile.verified);
  role<HTMLElement>("deleted").toggleAttribute("hidden", !deleted);
  followersChip.href = `${userPath(profile.handle)}/followers`;
  followingChip.href = `${userPath(profile.handle)}/following`;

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

      const bootstrapMatches =
        bootstrap?.handle.toLowerCase() === handle.toLowerCase();
      const initial = bootstrapMatches ? bootstrap!.profile : null;
      void (initial ? Promise.resolve(initial) : loadUserProfile(handle))
        .then((profile) => {
          currentProfile = profile;
          const isOwn = getAccount()?.profile.handle === profile.handle;
          document.title = `@${handle} | FXTeR`;
          userStatus.hidden = true;
          card.hidden = false;
          fillUserProfile(card, profile, isOwn);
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
      let activeQuery = params.get("q")?.trim() ?? "";
      let activeDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "")
        ? params.get("date")!
        : "";
      if (searchInput) searchInput.value = activeQuery;
      if (dateInput) dateInput.value = activeDate;

      const syncFilterUrl = () => {
        const nextUrl = new URL(location.href);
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
        bootstrapMatches && !activeQuery && !activeDate
          ? {
              posts: bootstrap!.posts,
              nextCursor: bootstrap!.nextCursor,
            }
          : null;

      const currentFilterOptions = () => {
        const q = activeQuery || undefined;
        const before = activeDate ? dateInputToEndIso(activeDate) : undefined;
        return q || before ? { q, before } : undefined;
      };

      const emptyLabel = () => {
        if (activeQuery && activeDate)
          return "该日期及之前没有找到匹配的帖子。";
        if (activeQuery) return "没有找到包含该关键词的帖子。";
        if (activeDate) return "该日期及之前没有帖子。";
        return "还没有发过帖子。";
      };

      reloadPosts = async (): Promise<void> => {
        const seq = ++requestSeq;
        const options = currentFilterOptions();
        syncFilterUi();
        try {
          const page =
            initialPage && !options
              ? initialPage
              : options
                ? await getUserPostPage(handle, null, options)
                : await loadAuthorPosts(handle);
          initialPage = null;
          if (seq !== requestSeq) return;
          cursor = page.nextCursor;
          bindPostList(
            postsRoot,
            page.posts,
            () => {},
            reloadPosts,
            false,
            emptyLabel(),
          );
          more.hidden = !cursor;
          syncFilterUi(page.posts.length);
        } catch (error: unknown) {
          if (seq !== requestSeq) return;
          postsRoot.replaceChildren(
            statusRow(
              error instanceof Error ? error.message : "帖子加载失败。",
            ),
          );
        }
      };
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
          bindPostList(postsRoot, page.posts, () => {}, reloadPosts, true);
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
      account?.profile.handle === currentProfile.handle,
    );
  });
};

onPageReady(() => {
  void mount();
});
