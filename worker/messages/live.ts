interface MessageSignal {
  type: "message";
  from: string;
  fromId?: string;
}

interface TypingSignal {
  type: "typing";
  from: string;
  fromId?: string;
}

interface ReadSignal {
  type: "read";
  from: string;
  readAt?: string;
}

interface PostStatsSignal {
  type: "post_stats";
  postId: string;
  likes: number;
  replies: number;
  reposts: number;
  views?: number;
}

type HubSignal = MessageSignal | TypingSignal | ReadSignal | PostStatsSignal;

function isValidSignal(signal: unknown): signal is HubSignal {
  if (!signal || typeof signal !== "object") return false;
  const record = signal as Record<string, unknown>;
  if (
    record.type === "message" ||
    record.type === "typing" ||
    record.type === "read"
  ) {
    return typeof record.from === "string";
  }
  if (record.type === "post_stats") {
    return (
      typeof record.postId === "string" &&
      typeof record.likes === "number" &&
      typeof record.replies === "number" &&
      typeof record.reposts === "number"
    );
  }
  return false;
}

export class DirectMessageHub {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/publish" && request.method === "POST") {
      const signal = (await request.json()) as unknown;
      if (!isValidSignal(signal)) {
        return new Response("Invalid signal", { status: 400 });
      }
      const payload = JSON.stringify(signal);
      for (const socket of this.state.getWebSockets()) {
        try {
          socket.send(payload);
        } catch {
          socket.close(1011, "Push failed");
        }
      }
      return new Response(null, { status: 204 });
    }

    if (
      url.pathname !== "/connect" ||
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    ) {
      return new Response("WebSocket upgrade required", { status: 426 });
    }

    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
}
