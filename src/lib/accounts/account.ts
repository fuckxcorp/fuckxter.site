import {
  confirmTranslated,
  getLanguage,
  setLanguage,
  t,
  type Language,
} from "../i18n";
import { navigate } from "astro:transitions/client";
import {
  getAccount,
  sendPresenceHeartbeat,
  signOut,
  stopImpersonation,
  type Account,
} from "./auth";
import { getUnreadCounts } from "../api";
import {
  avatarGradient,
  collapseSubmenus,
  hidePanel,
  isPanelOpen,
  showPanel,
} from "../ui/dom";
import { apiEndpoint } from "../core/http";
import { userPath } from "../core/urls";
import { mountAccountMotion } from "../ui/account-motion";

interface AccountControlsOptions {
  onAccountChange: () => void;
}

export interface AccountControls {
  sync: () => void;
  dispose: () => void;
}

export function mountAccountControls(
  container: HTMLElement,
  options: AccountControlsOptions,
): AccountControls {
  const accountWrap = container.querySelector<HTMLElement>(".account")!;
  const accountBtn = accountWrap.querySelector<HTMLButtonElement>(
    "[data-role=account-btn]",
  )!;
  const accountMenu = accountWrap.querySelector<HTMLElement>(
    "[data-role=account-menu]",
  )!;
  const authItems = accountMenu.querySelector<HTMLElement>(
    "[data-role=auth-items]",
  )!;
  const userItems = accountMenu.querySelector<HTMLElement>(
    "[data-role=user-items]",
  )!;
  const signoutItems = accountMenu.querySelector<HTMLElement>(
    "[data-role=signout-items]",
  )!;
  const menuAvatar = accountMenu.querySelector<HTMLElement>(
    "[data-role=menu-avatar]",
  )!;
  const menuName = accountMenu.querySelector<HTMLElement>(
    "[data-role=menu-name]",
  )!;
  const menuHandle = accountMenu.querySelector<HTMLElement>(
    "[data-role=menu-handle]",
  )!;
  const accountAvatar = container.querySelector<HTMLElement>(
    "[data-role=account-avatar]",
  )!;
  const accountIcon = container.querySelector<SVGElement>(
    "[data-role=account-icon]",
  )!;
  const noticeMenuItem = accountMenu.querySelector<HTMLElement>(
    "[data-role=notice-menu-item]",
  )!;
  const noticeMenuBadge = accountMenu.querySelector<HTMLElement>(
    "[data-role=notice-menu-badge]",
  )!;
  const accountNoticeDot = container.querySelector<HTMLElement>(
    "[data-role=account-notice-dot]",
  )!;
  const messageMenuItem = accountMenu.querySelector<HTMLElement>(
    "[data-role=message-menu-item]",
  )!;
  const messageMenuBadge = accountMenu.querySelector<HTMLElement>(
    "[data-role=message-menu-badge]",
  )!;
  const adminMenuItem = accountMenu.querySelector<HTMLElement>(
    "[data-role=admin-menu-item]",
  );
  const languageTrigger = accountMenu.querySelector<HTMLButtonElement>(
    "[data-account-open=language]",
  )!;
  const languageSubmenu = accountMenu.querySelector<HTMLElement>(
    "[data-role=language-submenu]",
  )!;
  const closeBtn = accountMenu.querySelector<HTMLButtonElement>(
    "[data-role=account-close]",
  );
  const syncLanguageMenu = () => {
    for (const item of languageSubmenu.querySelectorAll<HTMLElement>(
      "[data-language-choice]",
    ))
      item.setAttribute(
        "aria-checked",
        String(item.dataset.languageChoice === getLanguage()),
      );
  };
  let account: Account | null = getAccount();
  let unreadRequestId = 0;
  let unreadNotices = 0;
  let unreadMessages = 0;

  const syncUnreadDot = () => {
    accountNoticeDot.hidden = unreadNotices === 0 && unreadMessages === 0;
  };

  const setUnreadNotifications = (count: number) => {
    const unread = Math.max(0, Math.floor(count));
    const hasUnread = unread > 0;
    unreadNotices = unread;
    syncUnreadDot();
    noticeMenuBadge.hidden = !hasUnread;
    noticeMenuBadge.textContent = unread > 99 ? "99+" : String(unread);
    noticeMenuItem.classList.toggle("has-unread", hasUnread);
    noticeMenuItem.setAttribute(
      "aria-label",
      t(hasUnread ? `通知，${unread} 条未读` : "通知"),
    );
  };

  const setUnreadMessages = (count: number) => {
    const unread = Math.max(0, Math.floor(count));
    const hasUnread = unread > 0;
    unreadMessages = unread;
    syncUnreadDot();
    messageMenuBadge.hidden = !hasUnread;
    messageMenuBadge.textContent = unread > 99 ? "99+" : String(unread);
    messageMenuItem.classList.toggle("has-unread", hasUnread);
    messageMenuItem.setAttribute(
      "aria-label",
      t(hasUnread ? `私信，${unread} 条未读` : "私信"),
    );
  };

  const refreshUnread = async (owner: string) => {
    const requestId = ++unreadRequestId;
    try {
      const counts = await getUnreadCounts();
      if (requestId !== unreadRequestId) return;
      if (!account || account.profile.handle !== owner) return;
      setUnreadNotifications(counts.notifications);
      setUnreadMessages(counts.messages);
    } catch {}
  };

  const renderAccountUI = () => {
    if (account) {
      accountAvatar.hidden = false;
      accountIcon.setAttribute("style", "display:none");
      accountAvatar.setAttribute(
        "style",
        avatarGradient(account.profile.handle),
      );
      menuAvatar.setAttribute("style", avatarGradient(account.profile.handle));
      for (const element of [accountAvatar, menuAvatar]) {
        const image = document.createElement("img");
        image.className = "account-image";
        image.src = account.avatarUrl
          ? account.avatarUrl.startsWith("/")
            ? apiEndpoint(account.avatarUrl)
            : account.avatarUrl
          : "/user.avif";
        image.alt = "";
        image.decoding = "async";
        image.fetchPriority = "low";
        element.replaceChildren(image);
      }
      menuName.textContent = account.profile.name;
      menuHandle.textContent = `@${account.profile.handle}`;
      authItems.hidden = true;
      userItems.hidden = false;
      signoutItems.hidden = false;
      if (adminMenuItem) adminMenuItem.hidden = account.role !== "admin";
      accountBtn.setAttribute("aria-label", t("账号菜单"));
      accountBtn.title = t("账号菜单");
    } else {
      unreadRequestId += 1;
      setUnreadNotifications(0);
      setUnreadMessages(0);
      accountAvatar.hidden = true;
      accountIcon.removeAttribute("style");
      authItems.hidden = false;
      userItems.hidden = true;
      signoutItems.hidden = true;
      if (adminMenuItem) adminMenuItem.hidden = true;
      accountBtn.setAttribute("aria-label", t("登录或注册"));
      accountBtn.title = t("登录或注册");
    }
    syncImpersonateBanner(account);
    options.onAccountChange();
    syncLanguageMenu();
  };

  const syncImpersonateBanner = (current: Account | null) => {
    const existing = document.querySelector<HTMLElement>(
      "[data-role=impersonate-banner]",
    );
    if (!current?.impersonating) {
      existing?.remove();
      return;
    }
    let banner = existing;
    if (!banner) {
      banner = document.createElement("div");
      banner.className = "impersonate-banner";
      banner.dataset.role = "impersonate-banner";
      banner.setAttribute("role", "status");

      const text = document.createElement("span");
      text.className = "impersonate-banner-text";
      text.dataset.role = "impersonate-text";

      const returnBtn = document.createElement("button");
      returnBtn.type = "button";
      returnBtn.className = "impersonate-return-btn";
      returnBtn.dataset.role = "impersonate-return";
      returnBtn.addEventListener("click", async () => {
        returnBtn.disabled = true;
        returnBtn.textContent = t("正在切回…");
        try {
          await stopImpersonation();
          banner?.remove();
          location.href = "/admin";
        } catch {
          returnBtn.disabled = false;
          returnBtn.textContent = t("切回管理员");
        }
      });

      banner.append(text, returnBtn);
      document.body.append(banner);
    }

    const textEl = banner.querySelector<HTMLElement>(
      "[data-role=impersonate-text]",
    );
    const btnEl = banner.querySelector<HTMLButtonElement>(
      "[data-role=impersonate-return]",
    );
    if (textEl) {
      textEl.textContent = `${t("正在模拟")} @${current.profile.handle} ${t("视角")}`;
    }
    if (btnEl && !btnEl.disabled) {
      btnEl.textContent = `${t("切回管理员")} (@${current.impersonating.adminHandle})`;
    }
  };

  const motion = mountAccountMotion(accountMenu, accountBtn);

  const closeAccountMenu = () => {
    if (isPanelOpen(languageSubmenu))
      motion.setSubmenuOpen(languageSubmenu, false);
    collapseSubmenus(accountMenu);
    hidePanel(accountMenu);
    motion.setOpen(false);
    accountBtn.setAttribute("aria-expanded", "false");

    document.removeEventListener("click", onDocClick, true);
    document.removeEventListener("keydown", onMenuKeydown, true);
  };
  const onDocClick = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (accountWrap.contains(target)) return;
    const clickedTab =
      target instanceof Element && Boolean(target.closest(".topbar .tabs"));
    if (!clickedTab) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    closeAccountMenu();
  };
  const onMenuKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeAccountMenu();
      accountBtn.focus({ preventScroll: true });
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key))
      return;
    const items = [
      ...accountMenu.querySelectorAll<HTMLButtonElement>("button"),
    ].filter(
      (item) =>
        item.checkVisibility() &&
        !item.disabled &&
        !item.closest(".is-closing"),
    );
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (index +
              (event.key === "ArrowUp" || event.shiftKey ? -1 : 1) +
              items.length) %
            items.length;
    items[next].focus({ preventScroll: true });
  };

  accountBtn.addEventListener("click", () => {
    if (!isPanelOpen(accountMenu)) {
      renderAccountUI();
      if (account) {
        void refreshUnread(account.profile.handle);
      }
      showPanel(accountMenu);
      motion.setOpen(true);
      accountBtn.setAttribute("aria-expanded", "true");
      document.addEventListener("click", onDocClick, true);
      document.addEventListener("keydown", onMenuKeydown, true);
    } else {
      closeAccountMenu();
    }
  });

  closeBtn?.addEventListener("click", () => {
    closeAccountMenu();
    accountBtn.focus({ preventScroll: true });
  });

  languageTrigger.addEventListener("click", () => {
    const open = !isPanelOpen(languageSubmenu);
    if (open) {
      collapseSubmenus(accountMenu, languageSubmenu);
      showPanel(languageSubmenu);
    } else hidePanel(languageSubmenu);
    motion.setSubmenuOpen(languageSubmenu, open);
    languageTrigger.setAttribute("aria-expanded", String(open));
  });
  languageSubmenu.addEventListener("click", (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-language-choice]",
    );
    if (!item) return;
    setLanguage(item.dataset.languageChoice as Language);
    syncLanguageMenu();
  });

  accountMenu.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const authOpen = target.closest<HTMLButtonElement>("[data-auth-open]");
    if (authOpen) {
      closeAccountMenu();
      void navigate("/login");
      return;
    }
    const open = target.closest<HTMLButtonElement>("[data-account-open]");
    if (open) {
      if (open.dataset.accountOpen === "history") {
        closeAccountMenu();
        navigate("/history");
      } else if (open.dataset.accountOpen === "profile" && account) {
        closeAccountMenu();
        navigate(userPath(account.profile.handle));
      } else if (open.dataset.accountOpen === "notice" && account) {
        closeAccountMenu();
        navigate("/notice");
      } else if (open.dataset.accountOpen === "messages" && account) {
        closeAccountMenu();
        navigate("/messages");
      } else if (open.dataset.accountOpen === "saved" && account) {
        closeAccountMenu();
        navigate("/saved");
      } else if (
        open.dataset.accountOpen === "admin" &&
        account?.role === "admin"
      ) {
        closeAccountMenu();
        navigate("/admin");
      } else if (open.dataset.accountOpen === "personalization") {
        closeAccountMenu();
        navigate("/settings/personalization");
      } else if (open.dataset.accountOpen === "verified") {
        closeAccountMenu();
        navigate("/verified");
      } else if (open.dataset.accountOpen === "settings") {
        closeAccountMenu();
        navigate(account ? "/settings/profile" : "/settings/personalization");
      } else if (open.dataset.accountOpen === "help") {
        closeAccountMenu();
        navigate("/help");
      }
      return;
    }
    const action = target.closest<HTMLButtonElement>("[data-account-action]")
      ?.dataset.accountAction;
    if (action === "signout") {
      const name = account?.profile.handle;
      const ok = confirmTranslated(
        name
          ? `确定要注销 @${name} 吗？注销后需要重新登录。`
          : "确定要注销吗？注销后需要重新登录。",
      );
      if (!ok) return;
      void signOut().then(() => {
        account = null;
        closeAccountMenu();
        renderAccountUI();
      });
    }
  });

  const repositionSubmenus = () => {
    for (const submenu of accountMenu.querySelectorAll<HTMLElement>(
      ".submenu",
    )) {
      if (isPanelOpen(submenu)) showPanel(submenu);
    }
  };
  let lastHeartbeatAt = 0;
  const pingPresence = (force = false) => {
    if (!account || document.visibilityState === "hidden") return;
    const now = Date.now();
    if (!force && now - lastHeartbeatAt < 45_000) return;
    lastHeartbeatAt = now;
    void sendPresenceHeartbeat();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") pingPresence();
  };
  const heartbeatTimer = window.setInterval(() => pingPresence(), 90_000);
  document.addEventListener("visibilitychange", onVisibilityChange);

  window.addEventListener("resize", repositionSubmenus);
  renderAccountUI();
  pingPresence(true);

  return {
    sync: () => {
      account = getAccount();
      renderAccountUI();
      pingPresence();
    },
    dispose: () => {
      motion.dispose();
      window.clearInterval(heartbeatTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("resize", repositionSubmenus);
      document.removeEventListener("click", onDocClick, true);
      document.removeEventListener("keydown", onMenuKeydown, true);
    },
  };
}
