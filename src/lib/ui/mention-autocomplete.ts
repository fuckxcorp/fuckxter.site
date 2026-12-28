import { search } from "../api/posts";
import type { UserSummary } from "../core/types";
import { authorAvatar, el } from "./dom";

/**
 * 为任意发帖 / 回复文本框挂载 @handle 自动补全浮层。
 */
export function attachMentionAutocomplete(
  textarea: HTMLTextAreaElement,
): () => void {
  let popover: HTMLElement | null = null;
  let items: UserSummary[] = [];
  let activeIndex = 0;
  let mentionRange: { start: number; end: number } | null = null;
  let debounceTimer: number | undefined;
  let seq = 0;

  const close = () => {
    popover?.remove();
    popover = null;
    items = [];
    mentionRange = null;
    activeIndex = 0;
  };

  const applySelection = (user: UserSummary) => {
    if (!mentionRange) return;
    const before = textarea.value.slice(0, mentionRange.start);
    const after = textarea.value.slice(mentionRange.end);
    const insert = `@${user.handle} `;
    textarea.value = `${before}${insert}${after}`;
    const pos = before.length + insert.length;
    textarea.setSelectionRange(pos, pos);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.focus();
    close();
  };

  const render = () => {
    if (!items.length || !mentionRange) {
      close();
      return;
    }
    if (!popover) {
      popover = el("div", "mention-popover");
      popover.setAttribute("role", "listbox");
      document.body.append(popover);
    }
    const rect = textarea.getBoundingClientRect();
    popover.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 260))}px`;
    popover.style.top = `${Math.min(window.innerHeight - 240, rect.bottom + 6)}px`;
    popover.style.width = `${Math.min(280, Math.max(210, rect.width * 0.65))}px`;

    popover.replaceChildren(
      ...items.map((user, idx) => {
        const btn = el(
          "button",
          `mention-option${idx === activeIndex ? " is-active" : ""}`,
        );
        btn.type = "button";
        btn.setAttribute("role", "option");
        btn.append(
          authorAvatar(
            user.handle,
            user.name,
            "avatar mention-avatar",
            user.avatarUrl,
          ),
        );
        const info = el("span", "mention-info");
        const name = el("strong");
        name.textContent = user.name;
        const handle = el("small");
        handle.textContent = `@${user.handle}`;
        info.append(name, handle);
        btn.append(info);
        btn.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          applySelection(user);
        });
        return btn;
      }),
    );
  };

  const onInput = () => {
    const pos = textarea.selectionStart ?? textarea.value.length;
    const prefix = textarea.value.slice(0, pos);
    const match = /(?:^|[^A-Za-z0-9._%+-])@([\p{L}\p{N}\p{M}_-]{1,24})$/u.exec(
      prefix,
    );
    if (!match) {
      close();
      return;
    }
    const query = match[1];
    const start = pos - query.length - 1;
    mentionRange = { start, end: pos };

    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(async () => {
      const currentSeq = ++seq;
      try {
        const result = await search(query);
        if (currentSeq !== seq || !textarea.isConnected) return;
        items = result.users.slice(0, 6);
        activeIndex = 0;
        render();
      } catch {
        close();
      }
    }, 150);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!popover || !items.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeIndex = (activeIndex + 1) % items.length;
      render();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeIndex = (activeIndex - 1 + items.length) % items.length;
      render();
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      applySelection(items[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  const onBlur = () => {
    window.setTimeout(close, 160);
  };

  textarea.addEventListener("input", onInput);
  textarea.addEventListener("keydown", onKeyDown);
  textarea.addEventListener("blur", onBlur);

  return () => {
    window.clearTimeout(debounceTimer);
    close();
    textarea.removeEventListener("input", onInput);
    textarea.removeEventListener("keydown", onKeyDown);
    textarea.removeEventListener("blur", onBlur);
  };
}
