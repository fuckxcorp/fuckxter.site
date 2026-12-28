import type { FeedTab, Post } from "../core/types";

export interface ListViewSnapshot {
  key: string;
  scrollY: number;
  postId?: string;
  anchorOffset?: number;
  tab?: FeedTab;
  posts?: Post[];
  nextCursor?: string | null;
  done?: boolean;
  savedAt: number;
}

const STORAGE_PREFIX = "fk-scroll-v1:";
const SNAPSHOT_TTL = 15 * 60_000;
const memorySnapshots = new Map<string, ListViewSnapshot>();

let installed = false;
let pendingTraverseKey: string | null = null;
let activeLockCleanup: (() => void) | null = null;

export function currentRouteKey(url: URL | Location = location): string {
  return `${url.pathname}${url.search}`;
}

export function installScrollTracker(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  // 偵測瀏覽器原生返回／前進載入（例如整頁重新整理後按返回）
  try {
    const nav = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    if (nav?.type === "back_forward") {
      pendingTraverseKey = currentRouteKey();
    }
  } catch {}

  document.addEventListener("astro:before-preparation", (event) => {
    const navEvent = event as Event & {
      navigationType?: string;
      to?: URL;
    };
    if (navEvent.navigationType === "traverse" && navEvent.to) {
      pendingTraverseKey = currentRouteKey(navEvent.to);
    } else {
      pendingTraverseKey = null;
    }
  });

  window.addEventListener("popstate", () => {
    pendingTraverseKey = currentRouteKey();
  });

  document.addEventListener("astro:before-swap", () => {
    activeLockCleanup?.();
    activeLockCleanup = null;
  });
}

export function saveListSnapshot(
  snapshot: Omit<ListViewSnapshot, "key" | "savedAt"> & { key?: string },
): void {
  const key = snapshot.key ?? currentRouteKey();
  const full: ListViewSnapshot = {
    ...snapshot,
    key,
    scrollY: Math.max(0, Math.round(snapshot.scrollY)),
    savedAt: Date.now(),
  };
  memorySnapshots.set(key, full);
  try {
    // sessionStorage 僅存輕量定位資訊，避免超長列表撐爆容量
    const light = {
      key: full.key,
      scrollY: full.scrollY,
      postId: full.postId,
      anchorOffset: full.anchorOffset,
      tab: full.tab,
      savedAt: full.savedAt,
    };
    sessionStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(light));
  } catch {}
}

/**
 * 若目前頁面是透過「返回／前進」回到此路由，取出對應快照（一次性消費，避免正常點 Logo 回首頁被捲下去）。
 */
export function consumeBackSnapshot(
  key = currentRouteKey(),
): ListViewSnapshot | null {
  installScrollTracker();
  if (pendingTraverseKey !== key) return null;
  pendingTraverseKey = null;

  const now = Date.now();
  const inMem = memorySnapshots.get(key);
  if (inMem && now - inMem.savedAt < SNAPSHOT_TTL) {
    return inMem;
  }
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ListViewSnapshot;
    if (!parsed?.savedAt || now - parsed.savedAt >= SNAPSHOT_TTL) {
      sessionStorage.removeItem(`${STORAGE_PREFIX}${key}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function capturePostAnchor(
  container: ParentNode,
  postId: string | undefined,
): { scrollY: number; postId?: string; anchorOffset?: number } {
  const scrollY = window.scrollY;
  if (!postId) return { scrollY };
  const node = container.querySelector<HTMLElement>(
    `.post[data-post-id="${CSS.escape(postId)}"]`,
  );
  if (!node) return { scrollY, postId };
  return {
    scrollY,
    postId,
    anchorOffset: Math.round(node.getBoundingClientRect().top),
  };
}

/**
 * 像素級還原列表捲動位置，並在圖片解碼撐開高度的短暫窗口內鎖定原貼文錨點，
 * 一旦使用者主動捲動或超時即立即解除，絕不搶奪控制權。
 */
export function restoreListScroll(
  container: HTMLElement,
  snapshot: ListViewSnapshot,
): () => void {
  activeLockCleanup?.();

  let released = false;
  let timer = 0;
  let rafId = 0;
  let observer: ResizeObserver | null = null;

  const alignNow = () => {
    if (released || !container.isConnected) return;
    if (snapshot.postId) {
      const target = container.querySelector<HTMLElement>(
        `.post[data-post-id="${CSS.escape(snapshot.postId)}"]`,
      );
      if (target) {
        const desiredOffset =
          typeof snapshot.anchorOffset === "number"
            ? snapshot.anchorOffset
            : 96;
        const delta = target.getBoundingClientRect().top - desiredOffset;
        if (Math.abs(delta) > 1) {
          window.scrollTo({
            top: Math.max(0, window.scrollY + delta),
            behavior: "instant",
          });
        }
        return;
      }
    }
    if (Math.abs(window.scrollY - snapshot.scrollY) > 1) {
      window.scrollTo({
        top: Math.max(0, snapshot.scrollY),
        behavior: "instant",
      });
    }
  };

  const release = () => {
    if (released) return;
    released = true;
    if (timer) window.clearTimeout(timer);
    if (rafId) cancelAnimationFrame(rafId);
    observer?.disconnect();
    window.removeEventListener("wheel", release);
    window.removeEventListener("touchstart", release);
    window.removeEventListener("pointerdown", release);
    window.removeEventListener("keydown", onKey);
    if (activeLockCleanup === release) activeLockCleanup = null;
  };

  const onKey = (event: KeyboardEvent) => {
    if (
      [
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        " ",
      ].includes(event.key)
    ) {
      release();
    }
  };

  window.addEventListener("wheel", release, { passive: true, once: true });
  window.addEventListener("touchstart", release, { passive: true, once: true });
  window.addEventListener("pointerdown", release, {
    passive: true,
    once: true,
  });
  window.addEventListener("keydown", onKey);

  // 立即對齊一次，再在下一幀與容器尺寸隨圖片解碼變化時維持錨點穩定
  alignNow();
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    alignNow();
  });

  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => alignNow());
    observer.observe(container);
  }

  // 圖片載入穩定後自動釋放（最長 900ms）
  timer = window.setTimeout(release, 900);
  activeLockCleanup = release;
  return release;
}
