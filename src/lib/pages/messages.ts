import { navigate } from "astro:transitions/client";
import { t } from "../i18n";
import { MAX_DM_CHARS } from "../../../shared/rich-text";
import {
  getConversation,
  getConversations,
  markConversationRead,
  recallDirectMessage,
  sendDirectMessage,
  sendTypingIndicator,
  uploadMedia,
} from "../api";
import { hydrateSession } from "../accounts/auth";
import {
  connectLiveMessages,
  DM_LIVE_EVENT as LIVE_EVENT,
  type DmLiveSignal as LiveSignal,
} from "../messages/live-client";
import {
  avatarGradient,
  el,
  relativeTime,
  showToast,
  statusRow,
} from "../ui/dom";
import { ApiError, apiEndpoint } from "../core/http";
import { onPageReady } from "../core/page";
import type {
  Conversation,
  DirectMessage,
  FeedUser,
  MessageSuggestion,
  PostMedia,
  UserPresence,
} from "../core/types";
import {
  conversationPath,
  messagesPath,
  parseMessagePath,
  userPath,
} from "../core/urls";

const MAX_CHARS = MAX_DM_CHARS;

function fillAvatar(node: HTMLElement, user: FeedUser): void {
  node.setAttribute("style", avatarGradient(user.handle));
  const fallback = el("span", "avatar-fallback");
  fallback.textContent = [...user.name.trim()][0]?.toLocaleUpperCase() ?? "?";
  const image = el("img", "avatar-image");
  image.src = user.avatarUrl
    ? user.avatarUrl.startsWith("/")
      ? apiEndpoint(user.avatarUrl)
      : user.avatarUrl
    : "/user.avif";
  image.alt = user.name;
  image.loading = "lazy";
  image.decoding = "async";
  image.fetchPriority = "low";
  image.referrerPolicy = "no-referrer";
  node.replaceChildren(fallback, image);
}

function avatarNode(user: FeedUser, className: string): HTMLElement {
  const wrap = el("span", `avatar ${className}`);
  fillAvatar(wrap, user);
  return wrap;
}

function renderThreads(container: HTMLElement, threads: Conversation[]): void {
  container.replaceChildren();
  container.setAttribute("aria-busy", "false");
  if (threads.length === 0) return;
  for (const thread of threads) {
    const row = el("a", "thread");
    row.href = conversationPath(thread.other.handle);
    row.dataset.handle = thread.other.handle;
    if (thread.unread > 0) row.classList.add("is-unread");
    if (thread.other.handle === parseMessagePath(location.pathname)) {
      row.classList.add("is-active");
      row.setAttribute("aria-current", "page");
    }

    const avatarWrap = el("span", "thread-avatar-wrap");
    avatarWrap.append(avatarNode(thread.other, "thread-avatar"));
    if (thread.otherPresence?.online) {
      const dot = el("span", "thread-online-dot");
      dot.title = t("当前在线");
      avatarWrap.append(dot);
    }
    row.append(avatarWrap);

    const body = el("span", "thread-body");
    const top = el("span", "thread-top");
    const name = el("strong");
    name.textContent = thread.other.name;
    const handle = el("small");
    handle.textContent = thread.otherPresence
      ? thread.otherPresence.online
        ? t("在线")
        : thread.otherPresence.lastActiveAt
          ? `${t("最近在线")} ${relativeTime(thread.otherPresence.lastActiveAt)}`
          : `@${thread.other.handle}`
      : `@${thread.other.handle}`;
    const time = el("time");
    time.textContent = relativeTime(
      thread.lastMessage?.createdAt ?? thread.lastMessageAt,
    );
    top.append(name, handle, time);

    const preview = el("span", "thread-preview");
    if (thread.lastMessage) {
      if (thread.lastMessage.mine)
        preview.append(document.createTextNode("我："));
      const text = el("span");
      text.dataset.noTranslate = "";
      text.textContent = thread.lastMessage.body;
      preview.append(text);
    } else preview.textContent = t("还没有消息");

    body.append(top, preview);
    row.append(body);

    if (thread.unread > 0) {
      const badge = el("span", "thread-badge");
      badge.textContent = thread.unread > 99 ? "99+" : String(thread.unread);
      row.append(badge);
    }
    container.append(row);
  }
}

/** 快速发起会话：把互关的人放在最前面，点一下直接开聊 */
function renderQuickStart(
  hint: HTMLElement,
  container: HTMLElement,
  suggestions: MessageSuggestion[],
): void {
  container.replaceChildren();
  const usable = suggestions.filter((person) => person.canDm);
  if (usable.length === 0) {
    hint.textContent = "";
    container.append(
      statusRow("暂时没有可私信的联系人，可前往对方主页发起会话。"),
    );
    return;
  }
  const mutual = usable.filter((person) => person.mutual);
  for (const person of mutual) container.append(quickStartChip(person));
  for (const person of usable.filter((person) => !person.mutual)) {
    container.append(quickStartChip(person));
  }
  hint.textContent = mutual.length
    ? `互关 ${mutual.length} 人，其余是你关注的人`
    : "你关注的人";
}

function quickStartChip(person: MessageSuggestion): HTMLElement {
  const chip = el("button", "quick-start-chip");
  chip.type = "button";
  if (person.mutual) chip.classList.add("is-mutual");
  if (person.hasThread) chip.classList.add("is-existing");
  chip.append(avatarNode(person, "quick-start-avatar"));
  const name = el("span", "quick-start-name");
  name.textContent = person.name;
  chip.append(name);
  if (person.mutual) {
    const badge = el("span", "quick-start-badge");
    badge.textContent = t("互关");
    chip.append(badge);
  }
  chip.title = person.hasThread
    ? `继续和 ${person.name} 的会话`
    : `给 ${person.name} 发私信`;
  chip.addEventListener(
    "click",
    () => void navigate(conversationPath(person.handle)),
  );
  return chip;
}

function syncReadReceiptBadge(
  row: HTMLElement,
  message: DirectMessage,
  showBadge: boolean,
): void {
  const existing = row.querySelector<HTMLElement>(".chat-read-status");
  if (!showBadge) {
    existing?.remove();
    return;
  }
  const badge = existing ?? el("span", "chat-read-status is-read");
  badge.textContent = t("已读");
  if (message.readAt) {
    badge.title = `${t("已读")} · ${relativeTime(message.readAt)}`;
  } else {
    badge.removeAttribute("title");
  }
  if (!existing) {
    const foot = row.querySelector<HTMLElement>(".chat-foot");
    const recall = foot?.querySelector<HTMLElement>(".chat-recall");
    if (recall) recall.before(badge);
    else foot?.append(badge);
  }
}

function messageRow(
  message: DirectMessage,
  showReadBadge = false,
): HTMLElement {
  const row = el("div", `chat-row ${message.mine ? "is-mine" : "is-theirs"}`);
  row.dataset.id = message.id;
  const wrap = el("div", "chat-bubble-wrap");
  if (message.body) {
    const bubble = el("p", "chat-bubble");
    bubble.textContent = message.body;
    wrap.append(bubble);
  }
  if (message.media?.length) {
    const mediaBox = el("div", "chat-media-list");
    for (const item of message.media) {
      const a = el("a", "chat-media-link");
      const src = item.url.startsWith("/") ? apiEndpoint(item.url) : item.url;
      a.href = src;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      const img = document.createElement("img");
      img.className = "chat-media-img";
      img.src =
        item.contentType === "image/gif"
          ? src
          : `${src}${src.includes("?") ? "&" : "?"}preview=640`;
      img.alt = item.alt || "图片";
      img.loading = "lazy";
      a.append(img);
      mediaBox.append(a);
    }
    wrap.append(mediaBox);
  }
  const foot = el("div", "chat-foot");
  const time = el("time", "chat-time");
  time.textContent = relativeTime(message.createdAt);
  foot.append(time);
  if (message.mine) {
    const recall = el("button", "chat-recall");
    recall.type = "button";
    recall.dataset.recall = message.id;
    recall.textContent = t("撤回");
    foot.append(recall);
  }
  row.append(wrap, foot);
  syncReadReceiptBadge(row, message, showReadBadge);
  return row;
}

function renderMessages(
  container: HTMLElement,
  messages: DirectMessage[],
  follow = false,
  showReadReceipts = true,
): void {
  const top = container.scrollTop;
  const anchor = [...container.querySelectorAll<HTMLElement>(".chat-row")].find(
    (node) =>
      node.getBoundingClientRect().bottom >
      container.getBoundingClientRect().top,
  );
  const offset = anchor?.getBoundingClientRect().top ?? 0;
  const bottom = container.scrollHeight - top - container.clientHeight < 80;
  container.querySelectorAll(".status").forEach((node) => node.remove());
  const ids = new Set(messages.map((message) => message.id));
  const rows = new Map(
    [...container.querySelectorAll<HTMLElement>(".chat-row")].map((node) => [
      node.dataset.id!,
      node,
    ]),
  );
  for (const [id, node] of rows) if (!ids.has(id)) node.remove();
  let lastReadMineId: string | null = null;
  if (showReadReceipts) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].mine && messages[i].read) {
        lastReadMineId = messages[i].id;
        break;
      }
    }
  }
  let previous: HTMLElement | null = container.querySelector(".chat-more");
  for (const message of messages) {
    const showBadge = lastReadMineId === message.id;
    const node = rows.get(message.id) ?? messageRow(message, showBadge);
    const body = node.querySelector<HTMLElement>(".chat-bubble");
    if (body && body.textContent !== message.body)
      body.textContent = message.body;
    syncReadReceiptBadge(node, message, showBadge);
    if (
      previous
        ? previous.nextElementSibling !== node
        : container.firstElementChild !== node
    ) {
      if (previous) previous.after(node);
      else container.prepend(node);
    }
    previous = node;
  }
  if (!messages.length) container.append(statusRow("还没有消息，打个招呼吧。"));
  if (follow || bottom) container.scrollTop = container.scrollHeight;
  else if (anchor?.isConnected)
    container.scrollTop = top + anchor.getBoundingClientRect().top - offset;
  else container.scrollTop = top;
}

async function mountConversation(
  root: HTMLElement,
  handle: string,
): Promise<void> {
  const threadsPanel = root.querySelector<HTMLElement>(
    "[data-role=threads-panel]",
  )!;
  const chat = root.querySelector<HTMLElement>("[data-role=chat]")!;
  const list = root.querySelector<HTMLElement>("[data-role=chat-messages]")!;
  const form = root.querySelector<HTMLFormElement>("[data-role=chat-form]")!;
  const input = root.querySelector<HTMLTextAreaElement>(
    "[data-role=chat-input]",
  )!;
  const sendBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=chat-send]",
  )!;
  const status = root.querySelector<HTMLElement>("[data-role=chat-status]")!;
  const userLink = root.querySelector<HTMLAnchorElement>(
    "[data-role=chat-user]",
  )!;
  const profileLink = root.querySelector<HTMLAnchorElement>(
    "[data-role=chat-profile]",
  )!;
  const headAvatar = root.querySelector<HTMLElement>(
    "[data-role=chat-avatar]",
  )!;
  const headName = root.querySelector<HTMLElement>("[data-role=chat-name]")!;
  const headHandle = root.querySelector<HTMLElement>(
    "[data-role=chat-handle]",
  )!;
  const chatPresence = root.querySelector<HTMLElement>(
    "[data-role=chat-presence]",
  );
  const chatPresenceText = root.querySelector<HTMLElement>(
    "[data-role=chat-presence-text]",
  );
  const backBtn = root.querySelector<HTMLButtonElement>("[data-role=back]")!;

  let readReceiptsEnabled = true;
  let currentPresence: UserPresence | null = null;
  const syncChatPresence = (typingVisible = false) => {
    if (!chatPresence || !chatPresenceText) return;
    if (
      typingVisible ||
      !currentPresence ||
      (!currentPresence.online && !currentPresence.lastActiveAt)
    ) {
      chatPresence.hidden = true;
      chatPresence.classList.remove("is-online");
      return;
    }
    chatPresence.hidden = false;
    chatPresence.classList.toggle("is-online", currentPresence.online);
    chatPresenceText.textContent = currentPresence.online
      ? t("在线")
      : `${t("最近在线")} ${relativeTime(currentPresence.lastActiveAt!)}`;
  };

  threadsPanel.hidden = false;
  root.classList.add("has-conversation");
  root.querySelector<HTMLElement>("[data-role=chat-placeholder]")!.hidden =
    true;
  chat.hidden = false;
  headName.textContent = handle;
  headHandle.textContent = `@${handle}`;
  userLink.href = userPath(handle);
  profileLink.href = userPath(handle);
  input.disabled = true;
  backBtn.textContent = t("← 返回私信");
  backBtn.onclick = () => void navigate(messagesPath());

  const setStatus = (message: string) => {
    status.textContent = message;
    status.hidden = !message;
  };

  /** 对方的私信权限不允许时，输入框直接锁掉并说明原因 */
  let canSend = false;
  const syncSendState = () => {
    const length = [...input.value].length;
    sendBtn.disabled =
      sending || !canSend || length === 0 || length > MAX_CHARS;
  };

  let sending = false;
  let composing = false;
  let compositionEndedAt = 0;
  const stored = new Map<string, DirectMessage>();
  let olderCursor: string | null = null;
  let latestCursor: string | null = null;
  let loading = false;
  let paging = false;
  let refreshQueued = false;
  let initialized = false;
  const more = el("button", "ghost-btn chat-more");
  more.type = "button";
  more.textContent = t("加载更早消息");
  more.hidden = true;
  const notice = el("button", "ghost-btn chat-new");
  notice.type = "button";
  notice.textContent = t("有新消息");
  notice.hidden = true;
  list.before(notice);
  notice.onclick = () => {
    list.scrollTop = list.scrollHeight;
    notice.hidden = true;
  };
  list.addEventListener(
    "scroll",
    () => {
      if (list.scrollHeight - list.clientHeight - list.scrollTop < 80)
        notice.hidden = true;
    },
    { passive: true },
  );
  const applyConversation = (
    user: FeedUser,
    messages: DirectMessage[],
    follow = false,
    recent = true,
    receipts?: boolean,
    presence?: UserPresence | null,
  ) => {
    if (!root.isConnected) return;
    if (receipts !== undefined) readReceiptsEnabled = receipts;
    if (presence !== undefined) {
      currentPresence = presence;
      syncChatPresence(Boolean(typingBadge && !typingBadge.hidden));
    }
    userLink.href = userPath(user.handle);
    profileLink.href = userPath(user.handle);
    fillAvatar(headAvatar, user);
    headName.textContent = user.name;
    headHandle.textContent = `@${user.handle}`;
    const away = list.scrollHeight - list.clientHeight - list.scrollTop >= 80;
    const incoming = messages.some(
      (message) => !message.mine && !stored.has(message.id),
    );
    if (recent && !messages.length) stored.clear();
    if (recent && messages.length) {
      const first = messages[0];
      const ids = new Set(messages.map((message) => message.id));
      for (const [id, message] of stored)
        if (
          (message.createdAt > first.createdAt ||
            (message.createdAt === first.createdAt && id >= first.id)) &&
          !ids.has(id)
        )
          stored.delete(id);
    }
    messages.forEach((message) => stored.set(message.id, message));
    if (!more.isConnected) list.prepend(more);
    renderMessages(
      list,
      [...stored.values()].sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      ),
      follow || !initialized,
      readReceiptsEnabled,
    );
    if (initialized && incoming && away && !follow) notice.hidden = false;
    if (follow) notice.hidden = true;
    initialized = true;
  };

  const load = async (silent: boolean) => {
    if (loading || paging) {
      if (silent) refreshQueued = true;
      return;
    }
    loading = true;
    try {
      if (silent && latestCursor) {
        let after: string | null = latestCursor;
        let unread = 0;
        do {
          const update = await getConversation(handle, null, after);
          if (!root.isConnected) return;
          applyConversation(
            update.user,
            update.messages,
            false,
            false,
            update.readReceiptsEnabled,
            update.userPresence,
          );
          latestCursor = update.latestCursor ?? latestCursor;
          after = update.nextAfter ?? null;
          unread = update.unread;
        } while (after);
        if (unread > 0) await markConversationRead(handle);
        return;
      }
      const page = await getConversation(handle);
      if (!root.isConnected) return;
      if (!initialized) olderCursor = page.nextCursor ?? null;
      latestCursor = page.latestCursor ?? latestCursor;
      more.hidden = !olderCursor;
      applyConversation(
        page.user,
        page.messages,
        false,
        true,
        page.readReceiptsEnabled,
        page.userPresence,
      );
      canSend = page.canSend !== false;
      input.disabled = !canSend;
      input.placeholder = t(canSend ? "写点私信…" : "对方设置了私信权限");
      syncSendState();
      if (page.unread > 0) await markConversationRead(handle);
      if (!canSend)
        setStatus(page.hint ?? "对方设置了私信权限，暂时不能发消息。");
      else if (!silent) setStatus("");
    } catch (error) {
      if (!silent) {
        const message =
          error instanceof ApiError && error.status === 404
            ? "找不到这个用户。"
            : "私信加载失败，稍后再试。";
        if (!initialized) list.replaceChildren(statusRow(message));
        setStatus(message);
      }
    } finally {
      loading = false;
      if (refreshQueued && root.isConnected) {
        refreshQueued = false;
        void load(true);
      }
    }
  };
  const typingBadge = root.querySelector<HTMLElement>(
    "[data-role=chat-typing]",
  );
  const attachBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=chat-attach]",
  );
  const mediaInput = root.querySelector<HTMLInputElement>(
    "[data-role=chat-media-input]",
  );
  const mediaPreview = root.querySelector<HTMLElement>(
    "[data-role=chat-media-preview]",
  );
  let pendingMedia: PostMedia[] = [];
  let uploadingDmMedia = false;
  let lastTypingSentAt = 0;
  let typingHideTimer: number | undefined;

  const renderDmPreview = () => {
    if (!mediaPreview) return;
    mediaPreview.hidden = pendingMedia.length === 0;
    mediaPreview.replaceChildren(
      ...pendingMedia.map((item) => {
        const chip = el("div", "chat-media-chip");
        const img = document.createElement("img");
        const src = item.url.startsWith("/") ? apiEndpoint(item.url) : item.url;
        img.src =
          item.contentType === "image/gif"
            ? src
            : `${src}${src.includes("?") ? "&" : "?"}preview=640`;
        img.alt = item.alt;
        const rm = el("button", "chat-media-rm");
        rm.type = "button";
        rm.textContent = "×";
        rm.addEventListener("click", () => {
          pendingMedia = pendingMedia.filter((m) => m.id !== item.id);
          renderDmPreview();
          sendBtn.disabled =
            !canSend ||
            sending ||
            uploadingDmMedia ||
            (!input.value.trim() && pendingMedia.length === 0);
        });
        chip.append(img, rm);
        return chip;
      }),
    );
  };

  attachBtn?.addEventListener("click", () => {
    if (!canSend || uploadingDmMedia) return;
    mediaInput?.click();
  });

  mediaInput?.addEventListener("change", async () => {
    const files = [...(mediaInput.files ?? [])].slice(
      0,
      Math.max(0, 4 - pendingMedia.length),
    );
    mediaInput.value = "";
    if (!files.length) return;
    uploadingDmMedia = true;
    setStatus("图片上传中…");
    try {
      for (const file of files) {
        const uploaded = await uploadMedia(file);
        pendingMedia.push(uploaded);
      }
      setStatus("");
      renderDmPreview();
      sendBtn.disabled =
        !canSend ||
        sending ||
        (!input.value.trim() && pendingMedia.length === 0);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "图片上传失败");
    } finally {
      uploadingDmMedia = false;
    }
  });

  root.addEventListener(LIVE_EVENT, (event) => {
    const signal = (event as CustomEvent<LiveSignal>).detail;
    if (
      signal.type === "typing" &&
      signal.from.toLowerCase() === handle.toLowerCase()
    ) {
      if (typingBadge) {
        typingBadge.hidden = false;
        syncChatPresence(true);
        window.clearTimeout(typingHideTimer);
        typingHideTimer = window.setTimeout(() => {
          typingBadge.hidden = true;
          syncChatPresence(false);
        }, 3500);
      }
      return;
    }
    if (
      signal.type === "read" &&
      signal.from.toLowerCase() === handle.toLowerCase()
    ) {
      if (!readReceiptsEnabled) return;
      const readAt = signal.readAt ?? new Date().toISOString();
      let changed = false;
      for (const [id, msg] of stored) {
        if (msg.mine && !msg.read) {
          stored.set(id, { ...msg, read: true, readAt });
          changed = true;
        }
      }
      if (changed) {
        renderMessages(
          list,
          [...stored.values()].sort(
            (a, b) =>
              a.createdAt.localeCompare(b.createdAt) ||
              a.id.localeCompare(b.id),
          ),
          false,
          readReceiptsEnabled,
        );
      }
      return;
    }
    if (
      signal.type === "sync" ||
      signal.from.toLowerCase() === handle.toLowerCase()
    ) {
      if (typingBadge) {
        typingBadge.hidden = true;
        syncChatPresence(false);
      }
      void load(true);
    }
  });
  more.onclick = () => {
    if (!olderCursor || paging || loading) return;
    paging = true;
    more.disabled = true;
    void getConversation(handle, olderCursor)
      .then((page) => {
        if (!root.isConnected) return;
        olderCursor = page.nextCursor ?? null;
        more.hidden = !olderCursor;
        applyConversation(page.user, page.messages, false, false);
      })
      .catch((error) =>
        setStatus(
          error instanceof Error ? error.message : "私信加载失败，稍后再试。",
        ),
      )
      .finally(() => {
        paging = false;
        more.disabled = false;
        if (refreshQueued && root.isConnected) {
          refreshQueued = false;
          void load(true);
        }
      });
  };

  input.addEventListener("input", () => {
    syncSendState();
    if (pendingMedia.length > 0 && canSend && !sending && !uploadingDmMedia) {
      sendBtn.disabled = false;
    }
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
    const now = Date.now();
    if (canSend && input.value.trim() && now - lastTypingSentAt > 2500) {
      lastTypingSentAt = now;
      void sendTypingIndicator(handle).catch(() => {});
    }
  });
  list.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-recall]",
    );
    const id = button?.dataset.recall;
    if (!button || !id) return;
    button.disabled = true;
    button.textContent = t("撤回中…");
    void recallDirectMessage(handle, id)
      .then((page) => {
        stored.delete(id);
        applyConversation(page.user, page.messages);
        showToast("已撤回");
      })
      .catch(() => {
        button.disabled = false;
        button.textContent = t("撤回");
        showToast("撤回失败，请重试");
      });
  });
  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    compositionEndedAt = performance.now();
  });
  input.addEventListener("keydown", (event) => {
    if (
      composing ||
      event.isComposing ||
      event.key === "Process" ||
      (event.key === "Enter" && performance.now() - compositionEndedAt < 120)
    ) {
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  syncSendState();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    const mediaIDs = pendingMedia.map((m) => m.id);
    if (
      sending ||
      uploadingDmMedia ||
      composing ||
      performance.now() - compositionEndedAt < 120 ||
      (!text && mediaIDs.length === 0) ||
      !canSend
    )
      return;
    sending = true;
    sendBtn.disabled = true;
    setStatus("发送中…");
    void sendDirectMessage(handle, text, mediaIDs)
      .then((page) => {
        input.value = "";
        input.style.height = "";
        pendingMedia = [];
        renderDmPreview();
        setStatus("");
        latestCursor = page.latestCursor ?? latestCursor;
        applyConversation(page.user, page.messages, true);
      })
      .catch((error: unknown) => {
        setStatus(
          error instanceof ApiError && error.message
            ? error.message
            : "发送失败，请重试。",
        );
        showToast("私信发送失败");
      })
      .finally(() => {
        sending = false;
        syncSendState();
      });
  });

  await load(false);
}

async function mountThreadList(root: HTMLElement): Promise<void> {
  const panel = root.querySelector<HTMLElement>("[data-role=threads-panel]")!;
  const list = root.querySelector<HTMLElement>("[data-role=thread-list]")!;
  const summary = root.querySelector<HTMLElement>(
    "[data-role=threads-summary]",
  )!;
  const empty = root.querySelector<HTMLElement>("[data-role=threads-empty]")!;
  const quickHint = root.querySelector<HTMLElement>(
    "[data-role=quick-start-hint]",
  )!;
  const quickList = root.querySelector<HTMLElement>(
    "[data-role=quick-start-list]",
  )!;
  const backBtn = root.querySelector<HTMLButtonElement>("[data-role=back]")!;

  panel.hidden = false;
  backBtn.onclick = () =>
    history.length > 1 ? history.back() : (location.href = "/");

  const refresh = async () => {
    try {
      const page = await getConversations();
      if (!root.isConnected) return;
      if (list.dataset.ssr !== "true") renderThreads(list, page.threads);
      delete list.dataset.ssr;
      const active = parseMessagePath(location.pathname);
      for (const row of list.querySelectorAll<HTMLElement>(".thread")) {
        const selected = row.dataset.handle === active;
        row.classList.toggle("is-active", selected);
        if (selected) row.setAttribute("aria-current", "page");
      }
      renderQuickStart(quickHint, quickList, page.suggestions ?? []);
      empty.hidden = page.threads.length > 0;
      summary.textContent = t(
        page.unread > 0
          ? `${page.threads.length} 个会话 · ${page.unread} 条未读`
          : `${page.threads.length} 个会话`,
      );
    } catch {
      if (!root.isConnected) return;
      list.replaceChildren(statusRow("私信列表加载失败，请稍后再试。"));
      summary.textContent = t("加载失败");
    }
  };
  root.addEventListener(LIVE_EVENT, () => void refresh());
  await refresh();
}

onPageReady(() => {
  const root = document.querySelector<HTMLElement>("[data-messages]");
  if (!root || root.dataset.messagesMounted === "true") return;
  root.dataset.messagesMounted = "true";

  connectLiveMessages(root);
  const newChat = root.querySelector<HTMLButtonElement>(
    "[data-role=new-chat]",
  )!;
  const contacts = root.querySelector<HTMLElement>("[data-role=quick-start]")!;
  newChat.addEventListener("click", () => {
    contacts.hidden = !contacts.hidden;
    newChat.setAttribute("aria-expanded", String(!contacts.hidden));
  });

  void hydrateSession().then((account) => {
    if (!account) {
      void navigate("/");
      return;
    }
    const handle = parseMessagePath(location.pathname);
    void mountThreadList(root);
    if (handle) void mountConversation(root, handle);
  });
});
