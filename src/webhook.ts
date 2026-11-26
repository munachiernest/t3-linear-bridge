// Checks one Linear delivery and decides the status code Linear gets back.
import type { AgentSessionEvent } from "./event";
import { fresh, signed } from "./signature";

export type Delivery = { headers: Record<string, string | null>; body: string };

export const receiver = (secret: string, handle: (event: AgentSessionEvent) => Promise<void>) => {
  const seen = new Set<string>();
  return (delivery: Delivery): number => {
    if (!signed(delivery.body, delivery.headers["linear-signature"] ?? null, secret)) return 401;
    const event = JSON.parse(delivery.body) as AgentSessionEvent;
    if (!fresh(event.webhookTimestamp)) return 401;

    const id = delivery.headers["linear-delivery"];
    if (id) {
      if (seen.has(id)) return 200;
      seen.add(id);
      if (seen.size > 1000) seen.delete(seen.values().next().value!);
    }
    if (event.type === "AgentSessionEvent" && (event.action === "created" || event.action === "prompted")) {
      void handle(event);
    }
    return 200;
  };
};
