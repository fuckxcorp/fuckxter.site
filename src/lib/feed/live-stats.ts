import { apiEndpoint, apiRequest } from "../core/http";
import type { PostStats } from "../core/types";

export interface LivePostStats {
  postId: string;
  likes: number;
  replies: number;
  reposts: number;
  views?: number;
}

type StatsListener = {
  onUpdate: (update: LivePostStats) => void;
  getTrackedIds?: () => string[];
};

const listeners = new Set<StatsListener>();
let socket: WebSocket | null = null;
let reconnectTimer = 0;
let reconnectDelay = 1000;
let channel: BroadcastChannel | null = null;
let visibilityBound = false;

function liveStatsUrl(): string {
  const endpoint = new URL(apiEndpoint("/posts/live"), location.href);
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  return endpoint.toString();
}

function dispatchUpdate(update: LivePostStats): void {
  for (const listener of listeners) {
    try {
      listener.onUpdate(update);
    } catch {}
  }
}

export async function fetchPostStats(
  ids: string[],
): Promise<Record<string, PostStats>> {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 50);
  if (!unique.length) return {};
  try {
    const response = await apiRequest<{ stats: Record<string, PostStats> }>(
      "/posts/stats",
      {
        method: "POST",
        body: JSON.stringify({ ids: unique }),
      },
    );
    return response.stats ?? {};
  } catch {
    return {};
  }
}

async function resyncTrackedPosts(): Promise<void> {
  if (!listeners.size || document.hidden) return;
  const ids = new Set<string>();
  for (const listener of listeners) {
    if (!listener.getTrackedIds) continue;
    for (const id of listener.getTrackedIds()) {
      if (id) ids.add(id);
      if (ids.size >= 50) break;
    }
    if (ids.size >= 50) break;
  }
  if (!ids.size) return;
  const stats = await fetchPostStats([...ids]);
  for (const [postId, entry] of Object.entries(stats)) {
    dispatchUpdate({
      postId,
      likes: entry.likes,
      replies: entry.replies,
      reposts: entry.reposts,
      views: entry.views,
    });
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer || !listeners.size || document.hidden) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(15_000, reconnectDelay * 2);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = 0;
    connect();
  }, delay);
}

function disconnect(): void {
  if (reconnectTimer) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = 0;
  }
  if (socket) {
    const active = socket;
    socket = null;
    try {
      active.close();
    } catch {}
  }
}

function connect(): void {
  if (
    typeof WebSocket === "undefined" ||
    !listeners.size ||
    document.hidden ||
    socket
  ) {
    return;
  }
  try {
    const ws = new WebSocket(liveStatsUrl());
    socket = ws;
    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      reconnectDelay = 1000;
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      try {
        const payload = JSON.parse(event.data) as {
          type?: unknown;
          postId?: unknown;
          likes?: unknown;
          replies?: unknown;
          reposts?: unknown;
          views?: unknown;
        };
        if (
          payload.type === "post_stats" &&
          typeof payload.postId === "string" &&
          typeof payload.likes === "number" &&
          typeof payload.replies === "number" &&
          typeof payload.reposts === "number"
        ) {
          dispatchUpdate({
            postId: payload.postId,
            likes: payload.likes,
            replies: payload.replies,
            reposts: payload.reposts,
            views:
              typeof payload.views === "number" ? payload.views : undefined,
          });
        }
      } catch {}
    });
    ws.addEventListener("close", () => {
      if (socket === ws) socket = null;
      scheduleReconnect();
    });
    ws.addEventListener("error", () => {
      if (socket === ws) {
        try {
          ws.close();
        } catch {}
      }
    });
  } catch {
    socket = null;
    scheduleReconnect();
  }
}

function ensureChannel(): void {
  if (!channel && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("fxter-post-stats");
    channel.addEventListener("message", (event) => {
      const data = event.data as LivePostStats | null;
      if (data && typeof data.postId === "string") {
        dispatchUpdate(data);
      }
    });
  }
  if (!visibilityBound && typeof document !== "undefined") {
    visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        disconnect();
      } else if (listeners.size) {
        reconnectDelay = 1000;
        connect();
        void resyncTrackedPosts();
      }
    });
  }
}

export function emitLocalPostStats(update: LivePostStats): void {
  ensureChannel();
  try {
    channel?.postMessage(update);
  } catch {}
}

export function subscribePostStats(
  onUpdate: (update: LivePostStats) => void,
  getTrackedIds?: () => string[],
): () => void {
  ensureChannel();
  const entry: StatsListener = { onUpdate, getTrackedIds };
  listeners.add(entry);
  if (!document.hidden) connect();
  return () => {
    listeners.delete(entry);
    if (!listeners.size) disconnect();
  };
}
