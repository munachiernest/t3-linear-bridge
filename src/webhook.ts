// Checks one Linear delivery and decides the status code Linear gets back.
import type { AgentSessionEvent, IssueEvent, LinearEvent } from "./event";
import { fresh, signed } from "./signature";

export type Delivery = { headers: Record<string, string | null>; body: string };

type Handlers = {
  session: (event: AgentSessionEvent) => Promise<void>;
  issue: (event: IssueEvent) => Promise<void>;
};

export const receiver = (secret: string, on: Handlers) => {
  const seen = new Set<string>();
  return (delivery: Delivery): number => {
    if (!signed(delivery.body, delivery.headers["linear-signature"] ?? null, secret)) return 401;
    const event = JSON.parse(delivery.body) as LinearEvent;
    if (!fresh(event.webhookTimestamp)) return 401;

    const id = delivery.headers["linear-delivery"];
    if (id) {
      if (seen.has(id)) return 200;
      seen.add(id);
      if (seen.size > 1000) seen.delete(seen.values().next().value!);
    }
    if (event.type === "AgentSessionEvent" && (event.action === "created" || event.action === "prompted")) {
      void on.session(event);
    } else if (event.type === "Issue") {
      void on.issue(event);
    }
    return 200;
  };
};
