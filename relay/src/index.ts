// Public webhook URL for Linear. Each delivery is handed to the Mac over the
// WebSocket the bridge keeps open, and Linear gets the bridge's status code.
// When the Mac isn't connected, Linear gets 503 and retries later.
import { DurableObject } from "cloudflare:workers";

type Env = { HUB: DurableObjectNamespace<Hub>; RELAY_TOKEN: string };

const forwarded = ["linear-signature", "linear-delivery", "linear-event"];
const ackTimeoutMs = 4500;

export class Hub extends DurableObject<Env> {
  private pending = new Map<string, (status: number) => void>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req: Request) {
    if (req.headers.get("upgrade") === "websocket") {
      for (const old of this.ctx.getWebSockets()) old.close(1000, "replaced");
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server!);
      return new Response(null, { status: 101, webSocket: client });
    }
    const [socket] = this.ctx.getWebSockets();
    if (!socket) return new Response("Bridge offline", { status: 503 });
    const id = crypto.randomUUID();
    const headers = Object.fromEntries(forwarded.map((h) => [h, req.headers.get(h)]));
    const status = new Promise<number>((resolve) => {
      this.pending.set(id, resolve);
      setTimeout(() => resolve(504), ackTimeoutMs);
    });
    socket.send(JSON.stringify({ id, headers, body: await req.text() }));
    const code = await status;
    this.pending.delete(id);
    return new Response(null, { status: code });
  }

  async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer) {
    const { id, status } = JSON.parse(String(message)) as { id: string; status: number };
    this.pending.get(id)?.(status);
  }
}

export default {
  async fetch(req: Request, env: Env) {
    const { pathname } = new URL(req.url);
    const hub = env.HUB.get(env.HUB.idFromName("bridge"));
    if (pathname === "/webhook" && req.method === "POST") return hub.fetch(req);
    if (pathname === "/connect" && req.headers.get("upgrade") === "websocket") {
      const auth = req.headers.get("authorization") ?? "";
      const expected = `Bearer ${env.RELAY_TOKEN}`;
      const ok =
        auth.length === expected.length &&
        crypto.subtle.timingSafeEqual(
          new TextEncoder().encode(auth),
          new TextEncoder().encode(expected),
        );
      return ok ? hub.fetch(req) : new Response("Unauthorized", { status: 401 });
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
