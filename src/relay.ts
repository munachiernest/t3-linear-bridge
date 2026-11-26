// Keeps a WebSocket open to the relay Worker and answers each delivery it forwards.
import { relayUrl } from "./config";
import { log } from "./log";
import type { Delivery } from "./webhook";

const pingEveryMs = 30_000;
const pongWithinMs = 10_000;

export const connect = (token: string, receive: (delivery: Delivery) => number) => {
  let delay = 1000;

  const open = () => {
    const ws = new WebSocket(relayUrl, { headers: { authorization: `Bearer ${token}` } });
    let lastPong = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - lastPong > pingEveryMs + pongWithinMs) return ws.close(4000, "no pong");
      ws.send("ping");
    }, pingEveryMs);

    ws.onopen = () => {
      delay = 1000;
      log("relay connected");
    };
    ws.onmessage = ({ data }) => {
      if (data === "pong") {
        lastPong = Date.now();
        return;
      }
      const { id, headers, body } = JSON.parse(String(data)) as Delivery & { id: string };
      let status: number;
      try {
        status = receive({ headers, body });
      } catch (error) {
        log(`delivery ${headers["linear-delivery"]} failed: ${error}`);
        status = 500;
      }
      ws.send(JSON.stringify({ id, status }));
    };
    ws.onclose = ({ code, reason }) => {
      clearInterval(timer);
      log(`relay closed (${code} ${reason}); reconnecting in ${delay / 1000}s`);
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 30_000);
    };
  };

  open();
};
