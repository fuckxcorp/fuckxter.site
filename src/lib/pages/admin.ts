import { navigate } from "astro:transitions/client";
import {
  adminBatchDeleteComments,
  adminBatchPosts,
  adminDeleteComment,
  adminDeleteMedia,
  adminDeletePost,
  adminImpersonateUser,
  adminPurgeOrphanMedia,
  adminPurgeTrash,
  adminRestoreTrash,
  adminRevokeUserSessions,
  adminUpdatePostVisibility,
  adminUpdateUser,
  deleteAdminRedeemCode,
  generateAdminRedeemCodes,
  getAdminAnnouncements,
  getAdminComments,
  getAdminMedia,
  getAdminOverview,
  getAdminPosts,
  getAdminRedeemCodes,
  getAdminTrash,
  getAdminUsers,
  saveAdminVerifiedConfig,
  sendAdminAnnouncement,
} from "../api/admin";
import { hydrateSession } from "../accounts/auth";
import { ApiError, apiEndpoint } from "../core/http";
import type {
  AdminAnnouncementItem,
  AdminCommentItem,
  AdminMediaItem,
  AdminPostItem,
  AdminRedeemCodeItem,
  AdminTrashCommentItem,
  AdminTrashPostItem,
  AdminTrashUserItem,
  AdminUserItem,
  PostVisibility,
} from "../core/types";
import { userPath } from "../core/urls";
import { confirmTranslated, getLocale, t } from "../i18n";
import {
  authorAvatar,
  el,
  fmtCount,
  ICONS,
  relativeTime,
  showToast,
} from "../ui/dom";

type AdminTab =
  | "overview"
  | "posts"
  | "users"
  | "comments"
  | "media"
  | "trash"
  | "announcements"
  | "redeem";

type TrashType = "posts" | "comments" | "users";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(getLocale(), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function visibilityLabel(visibility: AdminPostItem["visibility"]): string {
  if (visibility === "private") return t("私密贴");
  if (visibility === "mutual") return t("仅互关可见");
  return t("公开可见");
}

function makeActionBtn(
  label: string,
  variant: "default" | "primary" | "danger" = "default",
): HTMLButtonElement {
  const btn = el(
    "button",
    `admin-btn${variant === "primary" ? " is-primary" : variant === "danger" ? " is-danger" : ""}`,
  );
  btn.type = "button";
  const span = el("span");
  span.textContent = t(label);
  btn.append(span);
  return btn;
}

export function mountAdminPage(): void {
  const root = document.querySelector<HTMLElement>("[data-admin]");
  if (!root || root.dataset.mounted === "true") return;
  root.dataset.mounted = "true";

  root
    .querySelector<HTMLButtonElement>("[data-role=back]")
    ?.addEventListener("click", () =>
      history.length > 1 ? history.back() : void navigate("/"),
    );

  const searchInput = root.querySelector<HTMLInputElement>(".search-input");
  searchInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const query = searchInput.value.trim();
    void navigate(query ? `/?q=${encodeURIComponent(query)}` : "/");
  });

  const gate = root.querySelector<HTMLElement>("[data-role=admin-gate]")!;
  const gateTitle = root.querySelector<HTMLElement>(
    "[data-role=admin-gate-title]",
  )!;
  const gateDesc = root.querySelector<HTMLElement>(
    "[data-role=admin-gate-desc]",
  )!;
  const gateHome = root.querySelector<HTMLAnchorElement>(
    "[data-role=admin-gate-home]",
  )!;
  const workspace = root.querySelector<HTMLElement>(
    "[data-role=admin-workspace]",
  )!;
  const refreshBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=admin-refresh]",
  )!;

  const tabs = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-admin-tab]"),
  ];
  const panels = [...root.querySelectorAll<HTMLElement>("[data-admin-panel]")];

  const kpisHost = root.querySelector<HTMLElement>("[data-role=admin-kpis]")!;
  const overviewPostsHost = root.querySelector<HTMLElement>(
    "[data-role=overview-posts]",
  )!;
  const overviewUsersHost = root.querySelector<HTMLElement>(
    "[data-role=overview-users]",
  )!;

  const postsForm = root.querySelector<HTMLFormElement>(
    "[data-role=posts-filter-form]",
  )!;
  const postsSearch = root.querySelector<HTMLInputElement>(
    "[data-role=posts-search]",
  )!;
  const postsHandle = root.querySelector<HTMLInputElement>(
    "[data-role=posts-handle]",
  )!;
  const postsVisibility = root.querySelector<HTMLSelectElement>(
    "[data-role=posts-visibility]",
  )!;
  const postsTotal = root.querySelector<HTMLElement>(
    "[data-role=posts-total]",
  )!;
  const postsList = root.querySelector<HTMLElement>(
    "[data-role=admin-posts-list]",
  )!;
  const postsBatchBar = root.querySelector<HTMLElement>(
    "[data-role=posts-batch-bar]",
  )!;
  const postsSelectAll = root.querySelector<HTMLInputElement>(
    "[data-role=posts-select-all]",
  )!;
  const postsSelectedCount = root.querySelector<HTMLElement>(
    "[data-role=posts-selected-count]",
  )!;
  const postsBatchPrivate = root.querySelector<HTMLButtonElement>(
    "[data-role=posts-batch-private]",
  )!;
  const postsBatchPublic = root.querySelector<HTMLButtonElement>(
    "[data-role=posts-batch-public]",
  )!;
  const postsBatchDelete = root.querySelector<HTMLButtonElement>(
    "[data-role=posts-batch-delete]",
  )!;

  const usersForm = root.querySelector<HTMLFormElement>(
    "[data-role=users-filter-form]",
  )!;
  const usersSearch = root.querySelector<HTMLInputElement>(
    "[data-role=users-search]",
  )!;
  const usersFilter = root.querySelector<HTMLSelectElement>(
    "[data-role=users-filter]",
  )!;
  const usersTotal = root.querySelector<HTMLElement>(
    "[data-role=users-total]",
  )!;
  const usersList = root.querySelector<HTMLElement>(
    "[data-role=admin-users-list]",
  )!;

  const commentsForm = root.querySelector<HTMLFormElement>(
    "[data-role=comments-filter-form]",
  )!;
  const commentsSearch = root.querySelector<HTMLInputElement>(
    "[data-role=comments-search]",
  )!;
  const commentsHandle = root.querySelector<HTMLInputElement>(
    "[data-role=comments-handle]",
  )!;
  const commentsTotal = root.querySelector<HTMLElement>(
    "[data-role=comments-total]",
  )!;
  const commentsList = root.querySelector<HTMLElement>(
    "[data-role=admin-comments-list]",
  )!;
  const commentsPostFilter = root.querySelector<HTMLElement>(
    "[data-role=comments-post-filter]",
  )!;
  const commentsPostLabel = root.querySelector<HTMLElement>(
    "[data-role=comments-post-label]",
  )!;
  const commentsPostClear = root.querySelector<HTMLButtonElement>(
    "[data-role=comments-post-clear]",
  )!;
  const commentsBatchBar = root.querySelector<HTMLElement>(
    "[data-role=comments-batch-bar]",
  )!;
  const commentsSelectAll = root.querySelector<HTMLInputElement>(
    "[data-role=comments-select-all]",
  )!;
  const commentsSelectedCount = root.querySelector<HTMLElement>(
    "[data-role=comments-selected-count]",
  )!;
  const commentsBatchDelete = root.querySelector<HTMLButtonElement>(
    "[data-role=comments-batch-delete]",
  )!;

  const mediaForm = root.querySelector<HTMLFormElement>(
    "[data-role=media-filter-form]",
  )!;
  const mediaSearch = root.querySelector<HTMLInputElement>(
    "[data-role=media-search]",
  )!;
  const mediaKind = root.querySelector<HTMLSelectElement>(
    "[data-role=media-kind]",
  )!;
  const mediaPurgeOrphans = root.querySelector<HTMLButtonElement>(
    "[data-role=media-purge-orphans]",
  )!;
  const mediaSummary = root.querySelector<HTMLElement>(
    "[data-role=media-summary]",
  )!;
  const mediaGrid = root.querySelector<HTMLElement>(
    "[data-role=admin-media-grid]",
  )!;

  const trashTabs = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-trash-type]"),
  ];
  const trashTotal = root.querySelector<HTMLElement>(
    "[data-role=trash-total]",
  )!;
  const trashList = root.querySelector<HTMLElement>(
    "[data-role=admin-trash-list]",
  )!;

  const announceForm = root.querySelector<HTMLFormElement>(
    "[data-role=announce-form]",
  )!;
  const announceTarget = root.querySelector<HTMLSelectElement>(
    "[data-role=announce-target]",
  )!;
  const announceHandle = root.querySelector<HTMLInputElement>(
    "[data-role=announce-handle]",
  )!;
  const announceTitle = root.querySelector<HTMLInputElement>(
    "[data-role=announce-title]",
  )!;
  const announceBody = root.querySelector<HTMLTextAreaElement>(
    "[data-role=announce-body]",
  )!;
  const announceHref = root.querySelector<HTMLInputElement>(
    "[data-role=announce-href]",
  )!;
  const announceSubmit = root.querySelector<HTMLButtonElement>(
    "[data-role=announce-submit]",
  )!;
  const announceStatus = root.querySelector<HTMLElement>(
    "[data-role=announce-status]",
  )!;
  const announcementsList = root.querySelector<HTMLElement>(
    "[data-role=admin-announcements-list]",
  )!;

  let activeTab: AdminTab = "overview";
  let activeTrashType: TrashType = "posts";
  let currentAdminId = "";
  let filteredPost: { id: string; label: string } | null = null;
  const selectedPostIds = new Set<string>();
  const selectedCommentIds = new Set<string>();
  let visiblePostIds: string[] = [];
  let visibleCommentIds: string[] = [];

  const syncPostsBatchUI = () => {
    const count = selectedPostIds.size;
    postsBatchBar.hidden = count === 0;
    postsSelectedCount.textContent = t(`已选 ${count} 条`);
    postsSelectAll.checked =
      visiblePostIds.length > 0 && count === visiblePostIds.length;
  };

  const syncCommentsBatchUI = () => {
    const count = selectedCommentIds.size;
    commentsBatchBar.hidden = count === 0;
    commentsSelectedCount.textContent = t(`已选 ${count} 条`);
    commentsSelectAll.checked =
      visibleCommentIds.length > 0 && count === visibleCommentIds.length;
  };

  const syncCommentsPostFilter = () => {
    if (!filteredPost) {
      commentsPostFilter.hidden = true;
      commentsPostLabel.textContent = "";
      return;
    }
    commentsPostFilter.hidden = false;
    commentsPostLabel.textContent = `${t("当前仅显示该帖子的回复")}：${filteredPost.label}`;
  };

  const inspectPostReplies = (post: AdminPostItem) => {
    const excerpt = (post.text || post.slug).replace(/\s+/g, " ").slice(0, 40);
    filteredPost = {
      id: post.id,
      label: `@${post.author.handle} · ${excerpt}`,
    };
    commentsSearch.value = "";
    commentsHandle.value = "";
    syncCommentsPostFilter();
    switchTab("comments");
  };

  const emptyBox = (message: string) => {
    const box = el("div", "admin-empty");
    box.textContent = t(message);
    return box;
  };

  /** 非線性滑出淡出並就地移除單條管理列，不重載整頁、不跳回頂部 */
  const removeRowSmoothly = (node: HTMLElement, onDone?: () => void) => {
    if (!node.isConnected) {
      onDone?.();
      return;
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.remove();
      onDone?.();
      return;
    }
    const height = node.getBoundingClientRect().height;
    node.style.overflow = "hidden";
    node.style.pointerEvents = "none";
    const anim = node.animate(
      [
        {
          opacity: 1,
          transform: "translate3d(0, 0, 0) scale(1)",
          maxHeight: `${height}px`,
        },
        {
          opacity: 0,
          transform: "translate3d(18px, 0, 0) scale(0.98)",
          maxHeight: "0px",
          paddingTop: "0px",
          paddingBottom: "0px",
          marginTop: "0px",
          marginBottom: "0px",
        },
      ],
      {
        duration: 280,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      },
    );
    void anim.finished
      .catch(() => {})
      .finally(() => {
        node.remove();
        onDone?.();
      });
  };

  const postsMoreWrap = root.querySelector<HTMLElement>(
    "[data-role=posts-more-wrap]",
  );
  const postsLoadMoreBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=posts-load-more]",
  );
  const usersMoreWrap = root.querySelector<HTMLElement>(
    "[data-role=users-more-wrap]",
  );
  const usersLoadMoreBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=users-load-more]",
  );
  const commentsMoreWrap = root.querySelector<HTMLElement>(
    "[data-role=comments-more-wrap]",
  );
  const commentsLoadMoreBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=comments-load-more]",
  );
  const mediaMoreWrap = root.querySelector<HTMLElement>(
    "[data-role=media-more-wrap]",
  );
  const mediaLoadMoreBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=media-load-more]",
  );

  let postsOffset = 0;
  let postsTotalCount = 0;
  let loadingMorePosts = false;
  let usersOffset = 0;
  let usersTotalCount = 0;
  let loadingMoreUsers = false;
  let commentsOffset = 0;
  let commentsTotalCount = 0;
  let loadingMoreComments = false;
  let mediaOffset = 0;
  let mediaTotalCount = 0;
  let mediaTotalBytes = 0;
  let mediaOrphanCount = 0;
  let loadingMoreMedia = false;

  const syncMoreButton = (
    wrap: HTMLElement | null,
    btn: HTMLButtonElement | null,
    loaded: number,
    total: number,
    unit: string,
  ) => {
    if (!wrap || !btn) return;
    const remaining = Math.max(0, total - loaded);
    wrap.hidden = remaining === 0;
    const label = btn.querySelector("span");
    if (label) {
      label.textContent = t(`加载更多${unit}（剩余 ${remaining}）`);
    }
  };

  const syncPostsSummary = () => {
    postsTotal.textContent =
      postsTotalCount > visiblePostIds.length
        ? t(`已显示 ${visiblePostIds.length} / 共 ${postsTotalCount} 条帖子`)
        : t(`共 ${postsTotalCount} 条帖子`);
    syncMoreButton(
      postsMoreWrap,
      postsLoadMoreBtn,
      visiblePostIds.length,
      postsTotalCount,
      "帖子",
    );
  };

  const syncCommentsSummary = () => {
    commentsTotal.textContent =
      commentsTotalCount > visibleCommentIds.length
        ? t(
            `已显示 ${visibleCommentIds.length} / 共 ${commentsTotalCount} 条评论`,
          )
        : t(`共 ${commentsTotalCount} 条评论`);
    syncMoreButton(
      commentsMoreWrap,
      commentsLoadMoreBtn,
      visibleCommentIds.length,
      commentsTotalCount,
      "评论",
    );
  };

  const renderPostRow = (
    post: AdminPostItem,
    onDeleted: (row: HTMLElement) => void,
    compact = false,
  ): HTMLElement => {
    const row = el("article", "admin-row");
    row.dataset.postId = post.id;
    const main = el("div", "admin-row-main");
    if (!compact) {
      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "admin-row-check";
      check.checked = selectedPostIds.has(post.id);
      check.setAttribute("aria-label", t("选择此帖子"));
      check.addEventListener("change", () => {
        if (check.checked) selectedPostIds.add(post.id);
        else selectedPostIds.delete(post.id);
        syncPostsBatchUI();
      });
      main.append(check);
    }
    main.append(
      authorAvatar(
        post.author.handle,
        post.author.name,
        "avatar",
        post.author.avatarUrl,
      ),
    );

    const body = el("div", "admin-row-body");
    const head = el("div", "admin-row-head");
    const name = el("a", "admin-row-name");
    name.href = userPath(post.author.handle);
    name.textContent = post.author.name;
    head.append(name);
    if (post.author.verified) {
      head.insertAdjacentHTML("beforeend", ICONS.verified);
    }
    const meta = el("span", "admin-row-meta");
    meta.textContent = `@${post.author.handle} · ${relativeTime(post.createdAt)}`;
    head.append(meta);

    const vis = el("span", "admin-tag");
    vis.textContent = visibilityLabel(post.visibility);
    head.append(vis);

    const text = el("p", "admin-row-text");
    text.textContent = post.text || t("（无正文内容）");

    const sub = el("div", "admin-row-sub");
    sub.textContent = `${post.stats.replies} ${t("回帖")} · ${post.stats.reposts} ${t("转发")} · ${post.stats.likes} ${t("喜欢")} · ${fmtCount(post.stats.views)} ${t("浏览")}${post.mediaCount ? ` · ${post.mediaCount} ${t("媒体")}` : ""}`;

    body.append(head, text, sub);
    main.append(body);

    if (post.coverUrl && !compact) {
      const thumb = el("div", "admin-thumb");
      const url = post.coverUrl.startsWith("/")
        ? apiEndpoint(post.coverUrl)
        : post.coverUrl;
      if (post.coverType?.startsWith("video/")) {
        const video = document.createElement("video");
        video.src = url;
        video.muted = true;
        video.playsInline = true;
        video.preload = "metadata";
        thumb.append(video);
      } else {
        const img = document.createElement("img");
        img.src =
          post.coverType === "image/gif"
            ? url
            : `${url}${url.includes("?") ? "&" : "?"}preview=640`;
        img.alt = "";
        img.loading = "lazy";
        thumb.append(img);
      }
      main.append(thumb);
    }

    const actions = el("div", "admin-row-actions");
    if (!compact) {
      const visSelect = document.createElement("select");
      visSelect.className = "admin-inline-select";
      visSelect.setAttribute("aria-label", t("可见性"));
      for (const [value, label] of [
        ["public", "公开可见"],
        ["mutual", "仅互关可见"],
        ["private", "私密贴"],
      ] as const) {
        const opt = document.createElement("option");
        opt.value = value;
        opt.textContent = t(label);
        visSelect.append(opt);
      }
      visSelect.value = post.visibility;
      visSelect.addEventListener("change", async () => {
        const nextVis = visSelect.value as PostVisibility;
        visSelect.disabled = true;
        try {
          await adminUpdatePostVisibility(post.id, nextVis);
          vis.textContent = visibilityLabel(nextVis);
          showToast("已更新帖子可见性");
        } catch (error) {
          visSelect.value = post.visibility;
          showToast(error instanceof Error ? error.message : "修改失败");
        } finally {
          visSelect.disabled = false;
        }
      });
      actions.append(visSelect);
    }
    if (post.stats.replies > 0) {
      const repliesBtn = makeActionBtn(`回复 (${post.stats.replies})`);
      repliesBtn.addEventListener("click", () => inspectPostReplies(post));
      actions.append(repliesBtn);
    }
    const viewLink = el("a", "admin-btn");
    viewLink.href = `/post/${encodeURIComponent(post.author.handle)}/${encodeURIComponent(post.slug)}`;
    const viewSpan = el("span");
    viewSpan.textContent = t("查看");
    viewLink.append(viewSpan);
    actions.append(viewLink);

    const delBtn = makeActionBtn("删除", "danger");
    delBtn.addEventListener("click", async () => {
      if (!confirmTranslated("确定强制删除这条帖子吗？此操作不可撤销。")) {
        return;
      }
      delBtn.disabled = true;
      try {
        await adminDeletePost(post.id);
        showToast("已删除帖子");
        onDeleted(row);
      } catch (error) {
        delBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "删除失败");
      }
    });
    actions.append(delBtn);

    row.append(main, actions);
    return row;
  };

  const renderUserRow = (
    user: AdminUserItem,
    onUpdated: () => void,
    compact = false,
  ): HTMLElement => {
    const row = el("article", "admin-row");
    const main = el("div", "admin-row-main");
    main.append(authorAvatar(user.handle, user.name, "avatar", user.avatarUrl));

    const body = el("div", "admin-row-body");
    const head = el("div", "admin-row-head");
    const name = el("a", "admin-row-name");
    name.href = userPath(user.handle);
    name.textContent = user.name;
    head.append(name);
    if (user.verified) {
      head.insertAdjacentHTML("beforeend", ICONS.verified);
    }
    const handle = el("span", "admin-row-meta");
    handle.textContent = `@${user.handle}`;
    head.append(handle);

    if (user.role === "admin") {
      const badge = el("span", "admin-tag is-brand");
      badge.textContent = t("管理员");
      head.append(badge);
    }
    if (user.suspendedAt) {
      const badge = el("span", "admin-tag is-danger");
      badge.textContent = t("已停用");
      head.append(badge);
    }

    const sub = el("div", "admin-row-sub");
    sub.textContent = `${user.email} · ${user.stats.posts} ${t("帖子")} · ${user.stats.followers} ${t("粉丝")} · ${user.stats.sessions} ${t("会话")} · ${formatDate(user.createdAt)}`;
    body.append(head, sub);
    main.append(body);

    const actions = el("div", "admin-row-actions");
    const isSelf = user.id === currentAdminId;

    const verifyBtn = makeActionBtn(
      user.verified ? "取消认证" : "授予认证",
      user.verified ? "default" : "primary",
    );
    verifyBtn.addEventListener("click", async () => {
      verifyBtn.disabled = true;
      try {
        await adminUpdateUser(user.id, { verified: !user.verified });
        showToast(user.verified ? "已取消认证" : "已授予认证");
        onUpdated();
      } catch (error) {
        verifyBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "操作失败");
      }
    });
    actions.append(verifyBtn);

    if (!compact) {
      const roleBtn = makeActionBtn(
        user.role === "admin" ? "撤销管理" : "设为管理",
      );
      roleBtn.disabled = isSelf;
      roleBtn.addEventListener("click", async () => {
        const nextRole = user.role === "admin" ? "user" : "admin";
        if (
          !confirmTranslated(
            nextRole === "admin"
              ? `确定将 @${user.handle} 设为管理员吗？`
              : `确定撤销 @${user.handle} 的管理员权限吗？`,
          )
        ) {
          return;
        }
        roleBtn.disabled = true;
        try {
          await adminUpdateUser(user.id, { role: nextRole });
          showToast(nextRole === "admin" ? "已设为管理员" : "已撤销管理员权限");
          onUpdated();
        } catch (error) {
          roleBtn.disabled = false;
          showToast(error instanceof Error ? error.message : "操作失败");
        }
      });
      actions.append(roleBtn);

      const kickBtn = makeActionBtn("踢出会话");
      kickBtn.addEventListener("click", async () => {
        kickBtn.disabled = true;
        try {
          await adminRevokeUserSessions(user.id);
          showToast("已清空该用户的登录会话");
          onUpdated();
        } catch (error) {
          kickBtn.disabled = false;
          showToast(error instanceof Error ? error.message : "操作失败");
        }
      });
      actions.append(kickBtn);

      if (!isSelf && !user.suspendedAt) {
        const impBtn = makeActionBtn("模拟登录", "primary");
        impBtn.addEventListener("click", async () => {
          if (
            !confirmTranslated(
              `确定以 @${user.handle} 的身份模拟登录吗？左下角可随时一键切回管理员。`,
            )
          ) {
            return;
          }
          impBtn.disabled = true;
          try {
            await adminImpersonateUser(user.id);
            await hydrateSession(true);
            location.href = "/";
          } catch (error) {
            impBtn.disabled = false;
            showToast(error instanceof Error ? error.message : "模拟登录失败");
          }
        });
        actions.append(impBtn);
      }
    }

    const suspendBtn = makeActionBtn(
      user.suspendedAt ? "恢复账号" : "停用账号",
      user.suspendedAt ? "primary" : "danger",
    );
    suspendBtn.disabled = isSelf;
    suspendBtn.addEventListener("click", async () => {
      const willSuspend = !user.suspendedAt;
      if (
        willSuspend &&
        !confirmTranslated(
          `确定停用 @${user.handle} 吗？停用后该用户将被立即强制登出。`,
        )
      ) {
        return;
      }
      suspendBtn.disabled = true;
      try {
        await adminUpdateUser(user.id, { suspended: willSuspend });
        showToast(willSuspend ? "账号已停用" : "账号已恢复");
        onUpdated();
      } catch (error) {
        suspendBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "操作失败");
      }
    });
    actions.append(suspendBtn);

    row.append(main, actions);
    return row;
  };

  const renderCommentRow = (
    comment: AdminCommentItem,
    onDeleted: (row: HTMLElement) => void,
  ): HTMLElement => {
    const row = el("article", "admin-row");
    row.dataset.commentId = comment.id;
    const main = el("div", "admin-row-main");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "admin-row-check";
    check.checked = selectedCommentIds.has(comment.id);
    check.setAttribute("aria-label", t("选择此回复"));
    check.addEventListener("change", () => {
      if (check.checked) selectedCommentIds.add(comment.id);
      else selectedCommentIds.delete(comment.id);
      syncCommentsBatchUI();
    });
    main.append(check);
    main.append(
      authorAvatar(
        comment.author.handle,
        comment.author.name,
        "avatar",
        comment.author.avatarUrl,
      ),
    );

    const body = el("div", "admin-row-body");
    const head = el("div", "admin-row-head");
    const name = el("a", "admin-row-name");
    name.href = userPath(comment.author.handle);
    name.textContent = comment.author.name;
    head.append(name);
    if (comment.author.verified) {
      head.insertAdjacentHTML("beforeend", ICONS.verified);
    }
    const meta = el("span", "admin-row-meta");
    meta.textContent = `@${comment.author.handle} · ${relativeTime(comment.createdAt)}`;
    head.append(meta);

    const text = el("p", "admin-row-text");
    text.textContent = comment.text || t("（图片／视频回复）");

    const sub = el("div", "admin-row-sub");
    sub.textContent = `${t("回复帖子")} @${comment.postAuthorHandle}：${comment.postExcerpt || comment.postSlug}${comment.mediaCount ? ` · ${comment.mediaCount} ${t("媒体")}` : ""}`;

    body.append(head, text, sub);
    main.append(body);

    const actions = el("div", "admin-row-actions");
    const viewLink = el("a", "admin-btn");
    viewLink.href = `/post/${encodeURIComponent(comment.postAuthorHandle)}/${encodeURIComponent(comment.postSlug)}#comment-${encodeURIComponent(comment.id)}`;
    const viewSpan = el("span");
    viewSpan.textContent = t("原帖");
    viewLink.append(viewSpan);
    actions.append(viewLink);

    const delBtn = makeActionBtn("删除", "danger");
    delBtn.addEventListener("click", async () => {
      if (!confirmTranslated("确定强制删除这条回复吗？")) return;
      delBtn.disabled = true;
      try {
        await adminDeleteComment(comment.id);
        showToast("已删除回复");
        onDeleted(row);
      } catch (error) {
        delBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "删除失败");
      }
    });
    actions.append(delBtn);

    row.append(main, actions);
    return row;
  };

  const renderAnnouncementRow = (item: AdminAnnouncementItem): HTMLElement => {
    const row = el("article", "admin-row");
    const body = el("div", "admin-row-body");
    const head = el("div", "admin-row-head");
    const title = el("strong");
    title.textContent = item.title;
    const badge = el("span", "admin-tag is-ok");
    badge.textContent = t(`已送达 ${item.recipientCount} 人`);
    head.append(title, badge);

    const text = el("p", "admin-row-text");
    text.textContent = item.body;

    const sub = el("div", "admin-row-sub");
    sub.textContent = `${formatDate(item.createdAt)}${item.href ? ` · ${item.href}` : ""}`;
    body.append(head, text, sub);
    row.append(body);
    return row;
  };

  const loadOverview = async () => {
    kpisHost.replaceChildren(emptyBox("正在加载…"));
    try {
      const data = await getAdminOverview();
      const kpis: Array<[string, number, string]> = [
        [
          t("注册用户"),
          data.counts.users,
          t(`24h 新增 +${data.counts.usersLast24h}`),
        ],
        [
          t("全站帖子"),
          data.counts.posts,
          t(`24h 新增 +${data.counts.postsLast24h}`),
        ],
        [t("全站评论"), data.counts.comments, t("累计有效回复")],
        [t("媒体附件"), data.counts.media, t("图片／GIF／视频")],
        [t("认证账号"), data.counts.verifiedUsers, t("蓝勾认证用户")],
        [t("已停用账号"), data.counts.suspendedUsers, t("已禁止登录")],
      ];
      kpisHost.replaceChildren(
        ...kpis.map(([label, value, delta]) => {
          const card = el("div", "admin-kpi");
          const l = el("span", "admin-kpi-label");
          l.textContent = label;
          const v = el("strong", "admin-kpi-value");
          v.textContent = fmtCount(value);
          const d = el("span", "admin-kpi-delta");
          d.textContent = delta;
          card.append(l, v, d);
          return card;
        }),
      );
      overviewPostsHost.replaceChildren(
        ...(data.recentPosts.length
          ? data.recentPosts.map((p) =>
              renderPostRow(p, (row) => removeRowSmoothly(row), true),
            )
          : [emptyBox("暂无帖子。")]),
      );
      overviewUsersHost.replaceChildren(
        ...(data.recentUsers.length
          ? data.recentUsers.map((u) =>
              renderUserRow(u, () => void loadOverview(), true),
            )
          : [emptyBox("暂无用户。")]),
      );
    } catch (error) {
      kpisHost.replaceChildren(
        emptyBox(error instanceof Error ? error.message : "加载失败。"),
      );
    }
  };

  const handlePostRowDeleted = (postId: string, row: HTMLElement) => {
    selectedPostIds.delete(postId);
    visiblePostIds = visiblePostIds.filter((id) => id !== postId);
    postsTotalCount = Math.max(0, postsTotalCount - 1);
    postsOffset = Math.max(0, postsOffset - 1);
    syncPostsBatchUI();
    syncPostsSummary();
    removeRowSmoothly(row, () => {
      if (visiblePostIds.length === 0) {
        postsList.replaceChildren(emptyBox("没有找到匹配的帖子。"));
      }
    });
  };

  const loadPosts = async (append = false) => {
    if (append) {
      if (loadingMorePosts || visiblePostIds.length >= postsTotalCount) return;
      loadingMorePosts = true;
      if (postsLoadMoreBtn) postsLoadMoreBtn.disabled = true;
    } else {
      selectedPostIds.clear();
      visiblePostIds = [];
      postsOffset = 0;
      postsTotalCount = 0;
      syncPostsBatchUI();
      if (postsMoreWrap) postsMoreWrap.hidden = true;
      postsList.replaceChildren(emptyBox("正在加载…"));
    }
    try {
      const data = await getAdminPosts({
        q: postsSearch.value,
        handle: postsHandle.value,
        visibility: postsVisibility.value,
        limit: 50,
        offset: append ? postsOffset : 0,
      });
      postsTotalCount = data.total;
      const existing = new Set(visiblePostIds);
      const fresh = data.posts.filter((p) => !existing.has(p.id));
      visiblePostIds.push(...fresh.map((p) => p.id));
      postsOffset = (append ? postsOffset : 0) + data.posts.length;
      syncPostsSummary();
      syncPostsBatchUI();
      const nodes = fresh.map((p) =>
        renderPostRow(p, (row) => handlePostRowDeleted(p.id, row)),
      );
      if (append) {
        postsList.append(...nodes);
      } else {
        postsList.replaceChildren(
          ...(nodes.length ? nodes : [emptyBox("没有找到匹配的帖子。")]),
        );
      }
    } catch (error) {
      if (!append) {
        postsList.replaceChildren(
          emptyBox(error instanceof Error ? error.message : "加载失败。"),
        );
      } else {
        showToast(error instanceof Error ? error.message : "加载更多失败");
      }
    } finally {
      loadingMorePosts = false;
      if (postsLoadMoreBtn) postsLoadMoreBtn.disabled = false;
    }
  };

  const loadUsers = async (append = false) => {
    if (append) {
      if (loadingMoreUsers || usersOffset >= usersTotalCount) return;
      loadingMoreUsers = true;
      if (usersLoadMoreBtn) usersLoadMoreBtn.disabled = true;
    } else {
      usersOffset = 0;
      usersTotalCount = 0;
      if (usersMoreWrap) usersMoreWrap.hidden = true;
      usersList.replaceChildren(emptyBox("正在加载…"));
    }
    try {
      const data = await getAdminUsers({
        q: usersSearch.value,
        filter: usersFilter.value,
        limit: 50,
        offset: append ? usersOffset : 0,
      });
      usersTotalCount = data.total;
      usersOffset = (append ? usersOffset : 0) + data.users.length;
      usersTotal.textContent =
        usersTotalCount > usersOffset
          ? t(`已显示 ${usersOffset} / 共 ${usersTotalCount} 位用户`)
          : t(`共 ${usersTotalCount} 位用户`);
      syncMoreButton(
        usersMoreWrap,
        usersLoadMoreBtn,
        usersOffset,
        usersTotalCount,
        "用户",
      );
      const nodes = data.users.map((u) =>
        renderUserRow(u, () => void loadUsers(false)),
      );
      if (append) {
        usersList.append(...nodes);
      } else {
        usersList.replaceChildren(
          ...(nodes.length ? nodes : [emptyBox("没有找到匹配的用户。")]),
        );
      }
    } catch (error) {
      if (!append) {
        usersList.replaceChildren(
          emptyBox(error instanceof Error ? error.message : "加载失败。"),
        );
      } else {
        showToast(error instanceof Error ? error.message : "加载更多失败");
      }
    } finally {
      loadingMoreUsers = false;
      if (usersLoadMoreBtn) usersLoadMoreBtn.disabled = false;
    }
  };

  const handleCommentRowDeleted = (commentId: string, row: HTMLElement) => {
    selectedCommentIds.delete(commentId);
    visibleCommentIds = visibleCommentIds.filter((id) => id !== commentId);
    commentsTotalCount = Math.max(0, commentsTotalCount - 1);
    commentsOffset = Math.max(0, commentsOffset - 1);
    syncCommentsBatchUI();
    syncCommentsSummary();
    removeRowSmoothly(row, () => {
      if (visibleCommentIds.length === 0) {
        commentsList.replaceChildren(emptyBox("没有找到匹配的评论。"));
      }
    });
  };

  const loadComments = async (append = false) => {
    if (append) {
      if (loadingMoreComments || visibleCommentIds.length >= commentsTotalCount)
        return;
      loadingMoreComments = true;
      if (commentsLoadMoreBtn) commentsLoadMoreBtn.disabled = true;
    } else {
      selectedCommentIds.clear();
      visibleCommentIds = [];
      commentsOffset = 0;
      commentsTotalCount = 0;
      syncCommentsBatchUI();
      if (commentsMoreWrap) commentsMoreWrap.hidden = true;
      commentsList.replaceChildren(emptyBox("正在加载…"));
    }
    try {
      const data = await getAdminComments({
        q: commentsSearch.value,
        handle: commentsHandle.value,
        postId: filteredPost?.id,
        limit: 50,
        offset: append ? commentsOffset : 0,
      });
      commentsTotalCount = data.total;
      const existing = new Set(visibleCommentIds);
      const fresh = data.comments.filter((c) => !existing.has(c.id));
      visibleCommentIds.push(...fresh.map((c) => c.id));
      commentsOffset = (append ? commentsOffset : 0) + data.comments.length;
      syncCommentsSummary();
      syncCommentsBatchUI();
      const nodes = fresh.map((c) =>
        renderCommentRow(c, (row) => handleCommentRowDeleted(c.id, row)),
      );
      if (append) {
        commentsList.append(...nodes);
      } else {
        commentsList.replaceChildren(
          ...(nodes.length ? nodes : [emptyBox("没有找到匹配的评论。")]),
        );
      }
    } catch (error) {
      if (!append) {
        commentsList.replaceChildren(
          emptyBox(error instanceof Error ? error.message : "加载失败。"),
        );
      } else {
        showToast(error instanceof Error ? error.message : "加载更多失败");
      }
    } finally {
      loadingMoreComments = false;
      if (commentsLoadMoreBtn) commentsLoadMoreBtn.disabled = false;
    }
  };

  const syncMediaSummary = () => {
    mediaSummary.textContent = `${t(`共 ${mediaTotalCount} 个文件`)} · ${formatBytes(mediaTotalBytes)} · ${t(`孤儿 ${mediaOrphanCount} 个`)}`;
    mediaPurgeOrphans.disabled = mediaOrphanCount === 0;
    syncMoreButton(
      mediaMoreWrap,
      mediaLoadMoreBtn,
      mediaOffset,
      mediaTotalCount,
      "媒体",
    );
  };

  const renderMediaCard = (item: AdminMediaItem): HTMLElement => {
    const card = el("article", "admin-media-card");
    card.dataset.mediaId = item.id;
    const stage = el("div", "admin-media-stage");
    const url = apiEndpoint(item.previewUrl);

    if (item.contentType.startsWith("video/")) {
      const video = document.createElement("video");
      video.src = url;
      video.muted = true;
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      stage.append(video);
    } else {
      const img = document.createElement("img");
      img.src = url;
      img.alt = item.originalName;
      img.loading = "lazy";
      stage.append(img);
    }

    const typeBadge = el("span", "admin-media-badge");
    typeBadge.textContent = item.contentType.startsWith("video/")
      ? "VIDEO"
      : item.contentType === "image/gif"
        ? "GIF"
        : "IMAGE";
    stage.append(typeBadge);

    if (item.isOrphan) {
      const orphanBadge = el("span", "admin-media-badge is-orphan");
      orphanBadge.textContent = t("孤儿文件");
      stage.append(orphanBadge);
    }

    const body = el("div", "admin-media-body");
    const nameEl = el("p", "admin-media-name");
    nameEl.title = item.originalName;
    nameEl.textContent = item.originalName || item.id;

    const meta1 = el("div", "admin-media-meta");
    meta1.textContent = `@${item.owner.handle} · ${formatBytes(item.byteSize)}`;

    const meta2 = el("div", "admin-media-meta");
    meta2.textContent = item.isOrphan
      ? `${t("无引用")} · ${relativeTime(item.createdAt)}`
      : `${t(`引用 ${item.refCount} 处`)} · ${relativeTime(item.createdAt)}`;

    const actions = el("div", "admin-media-actions");
    const openLink = el("a", "admin-btn");
    openLink.href = url;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    const openSpan = el("span");
    openSpan.textContent = t("原文件");
    openLink.append(openSpan);

    const delBtn = makeActionBtn("物理删除", "danger");
    delBtn.addEventListener("click", async () => {
      if (
        !confirmTranslated(
          "确定彻底物理删除这个媒体文件吗？将从 R2 移除并从关联帖子中剔除，不可撤销。",
        )
      ) {
        return;
      }
      delBtn.disabled = true;
      try {
        await adminDeleteMedia(item.id);
        showToast("已彻底删除媒体文件");
        mediaTotalCount = Math.max(0, mediaTotalCount - 1);
        mediaOffset = Math.max(0, mediaOffset - 1);
        mediaTotalBytes = Math.max(0, mediaTotalBytes - item.byteSize);
        if (item.isOrphan) mediaOrphanCount = Math.max(0, mediaOrphanCount - 1);
        syncMediaSummary();
        removeRowSmoothly(card, () => {
          if (mediaOffset === 0) {
            mediaGrid.replaceChildren(emptyBox("没有找到匹配的媒体文件。"));
          }
        });
      } catch (error) {
        delBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "删除失败");
      }
    });

    actions.append(openLink, delBtn);
    body.append(nameEl, meta1, meta2, actions);
    card.append(stage, body);
    return card;
  };

  const loadMedia = async (append = false) => {
    if (append) {
      if (loadingMoreMedia || mediaOffset >= mediaTotalCount) return;
      loadingMoreMedia = true;
      if (mediaLoadMoreBtn) mediaLoadMoreBtn.disabled = true;
    } else {
      mediaOffset = 0;
      mediaTotalCount = 0;
      if (mediaMoreWrap) mediaMoreWrap.hidden = true;
      mediaGrid.replaceChildren(emptyBox("正在加载…"));
    }
    try {
      const data = await getAdminMedia({
        q: mediaSearch.value,
        kind: mediaKind.value,
        limit: 48,
        offset: append ? mediaOffset : 0,
      });
      mediaTotalCount = data.total;
      mediaTotalBytes = data.totalBytes;
      mediaOrphanCount = data.orphanCount;
      mediaOffset = (append ? mediaOffset : 0) + data.items.length;
      syncMediaSummary();
      const cards = data.items.map(renderMediaCard);
      if (append) {
        mediaGrid.append(...cards);
      } else {
        mediaGrid.replaceChildren(
          ...(cards.length ? cards : [emptyBox("没有找到匹配的媒体文件。")]),
        );
      }
    } catch (error) {
      if (!append) {
        mediaGrid.replaceChildren(
          emptyBox(error instanceof Error ? error.message : "加载失败。"),
        );
      } else {
        showToast(error instanceof Error ? error.message : "加载更多失败");
      }
    } finally {
      loadingMoreMedia = false;
      if (mediaLoadMoreBtn) mediaLoadMoreBtn.disabled = false;
    }
  };

  const renderTrashRow = (
    type: TrashType,
    item: AdminTrashPostItem | AdminTrashCommentItem | AdminTrashUserItem,
  ): HTMLElement => {
    const row = el("article", "admin-row");
    const main = el("div", "admin-row-main");
    const body = el("div", "admin-row-body");
    const head = el("div", "admin-row-head");

    if (type === "users") {
      const u = item as AdminTrashUserItem;
      main.append(authorAvatar(u.handle, u.name, "avatar", u.avatarUrl));
      const name = el("strong", "admin-row-name");
      name.textContent = u.name;
      const meta = el("span", "admin-row-meta");
      meta.textContent = `@${u.handle} · ${u.email}`;
      head.append(name, meta);
      const sub = el("div", "admin-row-sub");
      sub.textContent = `${t("删除于")} ${formatDate(u.deletedAt)} · ${t("注册于")} ${formatDate(u.createdAt)}`;
      body.append(head, sub);
    } else if (type === "posts") {
      const p = item as AdminTrashPostItem;
      main.append(
        authorAvatar(
          p.author.handle,
          p.author.name,
          "avatar",
          p.author.avatarUrl,
        ),
      );
      const name = el("strong", "admin-row-name");
      name.textContent = p.author.name;
      const meta = el("span", "admin-row-meta");
      meta.textContent = `@${p.author.handle} · ${t("删除于")} ${relativeTime(p.deletedAt)}`;
      head.append(name, meta);
      const text = el("p", "admin-row-text");
      text.textContent = p.text || t("（无正文内容）");
      const sub = el("div", "admin-row-sub");
      sub.textContent = `${visibilityLabel(p.visibility)}${p.mediaCount ? ` · ${p.mediaCount} ${t("媒体")}` : ""}`;
      body.append(head, text, sub);
    } else {
      const c = item as AdminTrashCommentItem;
      main.append(
        authorAvatar(
          c.author.handle,
          c.author.name,
          "avatar",
          c.author.avatarUrl,
        ),
      );
      const name = el("strong", "admin-row-name");
      name.textContent = c.author.name;
      const meta = el("span", "admin-row-meta");
      meta.textContent = `@${c.author.handle} · ${t("删除于")} ${relativeTime(c.deletedAt)}`;
      head.append(name, meta);
      const text = el("p", "admin-row-text");
      text.textContent = c.text || t("（图片／视频回复）");
      const sub = el("div", "admin-row-sub");
      sub.textContent = `${t("原帖")} @${c.postAuthorHandle} / ${c.postSlug}`;
      body.append(head, text, sub);
    }

    main.append(body);

    const actions = el("div", "admin-row-actions");
    const restoreBtn = makeActionBtn("一键还原", "primary");
    restoreBtn.addEventListener("click", async () => {
      restoreBtn.disabled = true;
      try {
        await adminRestoreTrash(type, item.id);
        showToast("已还原");
        void loadTrash();
      } catch (error) {
        restoreBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "还原失败");
      }
    });

    const purgeBtn = makeActionBtn("彻底清除", "danger");
    purgeBtn.addEventListener("click", async () => {
      if (
        !confirmTranslated(
          "确定永久物理清除这条记录吗？清除后无法再从回收站恢复！",
        )
      ) {
        return;
      }
      purgeBtn.disabled = true;
      try {
        await adminPurgeTrash(type, item.id);
        showToast("已永久清除");
        void loadTrash();
      } catch (error) {
        purgeBtn.disabled = false;
        showToast(error instanceof Error ? error.message : "清除失败");
      }
    });

    actions.append(restoreBtn, purgeBtn);
    row.append(main, actions);
    return row;
  };

  const loadTrash = async () => {
    trashList.replaceChildren(emptyBox("正在加载…"));
    try {
      const data = await getAdminTrash(activeTrashType);
      const list =
        activeTrashType === "posts"
          ? (data.posts ?? [])
          : activeTrashType === "comments"
            ? (data.comments ?? [])
            : (data.users ?? []);
      trashTotal.textContent = t(`回收站共 ${list.length} 条`);
      trashList.replaceChildren(
        ...(list.length
          ? list.map((item) => renderTrashRow(activeTrashType, item))
          : [emptyBox("回收站当前为空。")]),
      );
    } catch (error) {
      trashList.replaceChildren(
        emptyBox(error instanceof Error ? error.message : "加载失败。"),
      );
    }
  };

  const loadAnnouncements = async () => {
    announcementsList.replaceChildren(emptyBox("正在加载…"));
    try {
      const data = await getAdminAnnouncements();
      announcementsList.replaceChildren(
        ...(data.announcements.length
          ? data.announcements.map(renderAnnouncementRow)
          : [emptyBox("还没有发送过系统公告。")]),
      );
    } catch (error) {
      announcementsList.replaceChildren(
        emptyBox(error instanceof Error ? error.message : "加载失败。"),
      );
    }
  };

  const redeemList = root.querySelector<HTMLElement>(
    "[data-role=admin-redeem-list]",
  );
  const redeemTotal = root.querySelector<HTMLElement>(
    "[data-role=redeem-total]",
  );
  const redeemGenForm = root.querySelector<HTMLFormElement>(
    "[data-role=redeem-gen-form]",
  );
  const redeemDuration = root.querySelector<HTMLSelectElement>(
    "[data-role=redeem-duration]",
  );
  const redeemCount = root.querySelector<HTMLInputElement>(
    "[data-role=redeem-count]",
  );
  const redeemNote = root.querySelector<HTMLInputElement>(
    "[data-role=redeem-note]",
  );
  const redeemGenStatus = root.querySelector<HTMLElement>(
    "[data-role=redeem-gen-status]",
  );
  const verifiedConfigForm = root.querySelector<HTMLFormElement>(
    "[data-role=verified-config-form]",
  );
  const verifiedSponsorUrl = root.querySelector<HTMLInputElement>(
    "[data-role=verified-sponsor-url]",
  );
  const verifiedSponsorNote = root.querySelector<HTMLTextAreaElement>(
    "[data-role=verified-sponsor-note]",
  );
  const verifiedConfigStatus = root.querySelector<HTMLElement>(
    "[data-role=verified-config-status]",
  );

  const renderRedeemRow = (item: AdminRedeemCodeItem): HTMLElement => {
    const row = el("article", "admin-row");
    const main = el("div", "admin-row-main");
    const head = el("div", "admin-row-head");
    const codeEl = el("strong");
    codeEl.textContent = item.code;
    codeEl.style.fontFamily =
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
    const durTag = el("span", "admin-tag");
    durTag.textContent =
      item.durationDays === 0 ? t("永久蓝勾") : t(`${item.durationDays} 天`);
    const statusTag = el("span", "admin-tag");
    statusTag.textContent = item.redeemedByHandle
      ? t(`已由 @${item.redeemedByHandle} 兑换`)
      : t("未使用");
    head.append(codeEl, durTag, statusTag);
    const meta = el("div", "admin-row-meta");
    meta.textContent = [
      item.note || t("无备注"),
      `${t("创建于")} ${relativeTime(item.createdAt)}`,
      item.redeemedAt ? `${t("兑换于")} ${relativeTime(item.redeemedAt)}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    main.append(head, meta);

    const actions = el("div", "admin-row-actions");
    const copyBtn = el("button", "admin-btn");
    copyBtn.type = "button";
    const copySpan = el("span");
    copySpan.textContent = t("复制");
    copyBtn.append(copySpan);
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(item.code);
        showToast("兑换码已复制");
      } catch {
        showToast(item.code);
      }
    });
    actions.append(copyBtn);

    if (!item.redeemedByHandle) {
      const delBtn = el("button", "admin-btn is-danger");
      delBtn.type = "button";
      const delSpan = el("span");
      delSpan.textContent = t("删除");
      delBtn.append(delSpan);
      delBtn.addEventListener("click", async () => {
        delBtn.disabled = true;
        try {
          await deleteAdminRedeemCode(item.code);
          showToast("兑换码已删除");
          await loadRedeem();
        } catch (error) {
          showToast(error instanceof Error ? error.message : "删除失败");
          delBtn.disabled = false;
        }
      });
      actions.append(delBtn);
    }

    row.append(main, actions);
    return row;
  };

  const loadRedeem = async () => {
    if (!redeemList) return;
    redeemList.replaceChildren(emptyBox("正在加载…"));
    try {
      const data = await getAdminRedeemCodes();
      if (verifiedSponsorUrl) {
        verifiedSponsorUrl.value = data.config.sponsorUrl;
      }
      if (verifiedSponsorNote) {
        verifiedSponsorNote.value = data.config.sponsorNote;
      }
      if (redeemTotal) {
        const unused = data.codes.filter((c) => !c.redeemedByHandle).length;
        redeemTotal.textContent = t(
          `共 ${data.codes.length} 个（未兑换 ${unused} 个）`,
        );
      }
      redeemList.replaceChildren(
        ...(data.codes.length
          ? data.codes.map(renderRedeemRow)
          : [emptyBox("还没有生成过认证兑换码。")]),
      );
    } catch (error) {
      redeemList.replaceChildren(
        emptyBox(error instanceof Error ? error.message : "加载失败。"),
      );
    }
  };

  verifiedConfigForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (verifiedConfigStatus) verifiedConfigStatus.textContent = t("正在保存…");
    try {
      await saveAdminVerifiedConfig({
        sponsorUrl: verifiedSponsorUrl?.value.trim() ?? "",
        sponsorNote: verifiedSponsorNote?.value.trim() ?? "",
      });
      if (verifiedConfigStatus) {
        verifiedConfigStatus.textContent = t("已保存 ✓ /verified 页面即时生效");
      }
    } catch (error) {
      if (verifiedConfigStatus) {
        verifiedConfigStatus.textContent =
          error instanceof Error ? error.message : t("保存失败");
      }
    }
  });

  redeemGenForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (redeemGenStatus) redeemGenStatus.textContent = t("正在生成…");
    try {
      const count = Number(redeemCount?.value ?? "1") || 1;
      const durationDays = Number(redeemDuration?.value ?? "0") || 0;
      const note = redeemNote?.value.trim() ?? "";
      const res = await generateAdminRedeemCodes({
        count,
        durationDays,
        note,
      });
      const codeText = res.codes.map((c) => c.code).join("\n");
      try {
        await navigator.clipboard.writeText(codeText);
        if (redeemGenStatus) {
          redeemGenStatus.textContent = t(
            `已生成 ${res.codes.length} 个兑换码并复制到剪贴板 ✓`,
          );
        }
      } catch {
        if (redeemGenStatus) {
          redeemGenStatus.textContent = t(
            `已生成 ${res.codes.length} 个兑换码 ✓`,
          );
        }
      }
      if (redeemNote) redeemNote.value = "";
      await loadRedeem();
    } catch (error) {
      if (redeemGenStatus) {
        redeemGenStatus.textContent =
          error instanceof Error ? error.message : t("生成失败");
      }
    }
  });

  const loadActiveTab = () => {
    if (activeTab === "overview") return loadOverview();
    if (activeTab === "posts") return loadPosts();
    if (activeTab === "users") return loadUsers();
    if (activeTab === "comments") return loadComments();
    if (activeTab === "media") return loadMedia();
    if (activeTab === "trash") return loadTrash();
    if (activeTab === "redeem") return loadRedeem();
    return loadAnnouncements();
  };

  const switchTab = (tab: AdminTab) => {
    activeTab = tab;
    for (const btn of tabs) {
      btn.classList.toggle("is-active", btn.dataset.adminTab === tab);
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.adminPanel !== tab;
    }
    void loadActiveTab();
  };

  for (const btn of tabs) {
    btn.addEventListener("click", () => {
      const target = btn.dataset.adminTab as AdminTab | undefined;
      if (target) switchTab(target);
    });
  }

  for (const jump of root.querySelectorAll<HTMLButtonElement>(
    "[data-admin-jump]",
  )) {
    jump.addEventListener("click", () => {
      const target = jump.dataset.adminJump as AdminTab | undefined;
      if (target) switchTab(target);
    });
  }

  refreshBtn.addEventListener("click", () => void loadActiveTab());

  postsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void loadPosts();
  });
  postsVisibility.addEventListener("change", () => void loadPosts());

  usersForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void loadUsers();
  });
  usersFilter.addEventListener("change", () => void loadUsers());

  commentsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void loadComments();
  });

  commentsPostClear.addEventListener("click", () => {
    filteredPost = null;
    syncCommentsPostFilter();
    void loadComments();
  });

  postsSelectAll.addEventListener("change", () => {
    if (postsSelectAll.checked) {
      visiblePostIds.forEach((id) => selectedPostIds.add(id));
    } else {
      selectedPostIds.clear();
    }
    for (const box of postsList.querySelectorAll<HTMLInputElement>(
      ".admin-row-check",
    )) {
      box.checked = postsSelectAll.checked;
    }
    syncPostsBatchUI();
  });

  const runPostsBatch = async (
    action: "delete" | PostVisibility,
    confirmText: string,
    doneText: string,
  ) => {
    const ids = [...selectedPostIds];
    if (!ids.length) return;
    if (!confirmTranslated(confirmText)) return;
    try {
      const res = await adminBatchPosts(ids, action);
      showToast(`${t(doneText)}（${res.affected}）`);
      const idSet = new Set(ids);
      selectedPostIds.clear();
      if (action === "delete") {
        visiblePostIds = visiblePostIds.filter((id) => !idSet.has(id));
        postsTotalCount = Math.max(0, postsTotalCount - res.affected);
        postsOffset = Math.max(0, postsOffset - ids.length);
        syncPostsSummary();
        syncPostsBatchUI();
        for (const id of ids) {
          const row = postsList.querySelector<HTMLElement>(
            `.admin-row[data-post-id="${CSS.escape(id)}"]`,
          );
          if (row) {
            removeRowSmoothly(row, () => {
              if (visiblePostIds.length === 0) {
                postsList.replaceChildren(emptyBox("没有找到匹配的帖子。"));
              }
            });
          }
        }
      } else {
        for (const id of ids) {
          const row = postsList.querySelector<HTMLElement>(
            `.admin-row[data-post-id="${CSS.escape(id)}"]`,
          );
          if (!row) continue;
          const tag = row.querySelector<HTMLElement>(".admin-tag");
          if (tag) tag.textContent = visibilityLabel(action);
          const sel = row.querySelector<HTMLSelectElement>(
            ".admin-inline-select",
          );
          if (sel) sel.value = action;
          const chk = row.querySelector<HTMLInputElement>(".admin-row-check");
          if (chk) chk.checked = false;
        }
        syncPostsBatchUI();
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "批量操作失败");
    }
  };

  postsLoadMoreBtn?.addEventListener("click", () => void loadPosts(true));
  usersLoadMoreBtn?.addEventListener("click", () => void loadUsers(true));
  commentsLoadMoreBtn?.addEventListener("click", () => void loadComments(true));
  mediaLoadMoreBtn?.addEventListener("click", () => void loadMedia(true));

  postsBatchPrivate.addEventListener(
    "click",
    () =>
      void runPostsBatch(
        "private",
        `确定将选中的 ${selectedPostIds.size} 条帖子批量设为私密（强制隐藏）吗？`,
        "已批量设为私密",
      ),
  );
  postsBatchPublic.addEventListener(
    "click",
    () =>
      void runPostsBatch(
        "public",
        `确定将选中的 ${selectedPostIds.size} 条帖子批量恢复为公开可见吗？`,
        "已批量恢复公开",
      ),
  );
  postsBatchDelete.addEventListener(
    "click",
    () =>
      void runPostsBatch(
        "delete",
        `确定批量删除选中的 ${selectedPostIds.size} 条帖子吗？（可在回收站还原）`,
        "已批量删除帖子",
      ),
  );

  commentsSelectAll.addEventListener("change", () => {
    if (commentsSelectAll.checked) {
      visibleCommentIds.forEach((id) => selectedCommentIds.add(id));
    } else {
      selectedCommentIds.clear();
    }
    for (const box of commentsList.querySelectorAll<HTMLInputElement>(
      ".admin-row-check",
    )) {
      box.checked = commentsSelectAll.checked;
    }
    syncCommentsBatchUI();
  });

  commentsBatchDelete.addEventListener("click", async () => {
    const ids = [...selectedCommentIds];
    if (!ids.length) return;
    if (
      !confirmTranslated(
        `确定批量删除选中的 ${ids.length} 条回复吗？（可在回收站还原）`,
      )
    ) {
      return;
    }
    try {
      const res = await adminBatchDeleteComments(ids);
      showToast(`${t("已批量删除回复")}（${res.affected}）`);
      const idSet = new Set(ids);
      selectedCommentIds.clear();
      visibleCommentIds = visibleCommentIds.filter((id) => !idSet.has(id));
      commentsTotalCount = Math.max(0, commentsTotalCount - res.affected);
      commentsOffset = Math.max(0, commentsOffset - ids.length);
      syncCommentsSummary();
      syncCommentsBatchUI();
      for (const id of ids) {
        const row = commentsList.querySelector<HTMLElement>(
          `.admin-row[data-comment-id="${CSS.escape(id)}"]`,
        );
        if (row) {
          removeRowSmoothly(row, () => {
            if (visibleCommentIds.length === 0) {
              commentsList.replaceChildren(emptyBox("没有找到匹配的评论。"));
            }
          });
        }
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "批量删除失败");
    }
  });

  mediaForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void loadMedia();
  });
  mediaKind.addEventListener("change", () => void loadMedia());
  mediaPurgeOrphans.addEventListener("click", async () => {
    if (
      !confirmTranslated(
        "确定彻底清理全部无引用的孤儿媒体文件吗？此操作将直接从 R2 删除，不可撤销。",
      )
    ) {
      return;
    }
    mediaPurgeOrphans.disabled = true;
    try {
      const res = await adminPurgeOrphanMedia();
      showToast(
        `${t("已清理孤儿媒体")} ${res.deletedCount} 个（${formatBytes(res.freedBytes)}）`,
      );
      void loadMedia();
    } catch (error) {
      mediaPurgeOrphans.disabled = false;
      showToast(error instanceof Error ? error.message : "清理失败");
    }
  });

  for (const btn of trashTabs) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.trashType as TrashType | undefined;
      if (!next) return;
      activeTrashType = next;
      for (const item of trashTabs) {
        item.classList.toggle("is-primary", item.dataset.trashType === next);
      }
      void loadTrash();
    });
  }

  announceTarget.addEventListener("change", () => {
    const isHandle = announceTarget.value === "handle";
    announceHandle.hidden = !isHandle;
    announceHandle.required = isHandle;
  });

  announceForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    announceSubmit.disabled = true;
    announceStatus.classList.remove("is-error");
    announceStatus.textContent = t("正在推送…");
    try {
      const result = await sendAdminAnnouncement({
        title: announceTitle.value,
        body: announceBody.value,
        href: announceHref.value,
        target: announceTarget.value === "handle" ? "handle" : "all",
        handle: announceHandle.value,
      });
      announceTitle.value = "";
      announceBody.value = "";
      announceHref.value = "";
      announceHandle.value = "";
      announceStatus.textContent = t(`已成功推送给 ${result.sent} 位用户。`);
      showToast("系统公告已发送");
      void loadAnnouncements();
    } catch (error) {
      announceStatus.classList.add("is-error");
      announceStatus.textContent =
        error instanceof Error ? error.message : t("推送失败，请重试。");
    } finally {
      announceSubmit.disabled = false;
    }
  });

  void hydrateSession().then((account) => {
    if (!root.isConnected) return;
    if (!account) {
      gateTitle.textContent = t("请先登录管理员账号");
      gateDesc.textContent = t("管理后台仅限具备管理员角色的账号访问。");
      gateHome.href = "/login";
      gateHome.querySelector("span")!.textContent = t("前往登录");
      gateHome.hidden = false;
      return;
    }
    if (account.role !== "admin") {
      gateTitle.textContent = t("403 · 无管理员权限");
      gateDesc.textContent = t(
        "当前账号没有管理员权限。如需授权，请在 D1 数据库中将该账号的 users.role 更新为 admin。",
      );
      gateHome.hidden = false;
      return;
    }
    currentAdminId = account.id;
    gate.hidden = true;
    workspace.hidden = false;
    refreshBtn.hidden = false;
    void loadOverview().catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 403) {
        workspace.hidden = true;
        refreshBtn.hidden = true;
        gate.hidden = false;
        gateTitle.textContent = t("403 · 无管理员权限");
        gateHome.hidden = false;
      }
    });
  });
}
