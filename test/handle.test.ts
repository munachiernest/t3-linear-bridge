import { describe, expect, test } from "bun:test";
import type { AgentSessionEvent } from "../src/event";
import { handler } from "../src/handle";
import type { Linear, Routing } from "../src/linear";

const link = "https://app.t3.codes/threads/env/mcp%3Aabc";

const stop: AgentSessionEvent = {
  type: "AgentSessionEvent",
  action: "prompted",
  webhookTimestamp: Date.now(),
  agentSession: {
    id: "session-1",
    issue: { id: "issue-1", identifier: "ACC-12", title: "Fix focus ring", url: "https://linear.app/x/issue/ACC-12", team: { key: "ACC" } },
  },
  agentActivity: { content: { type: "prompt", body: "" }, signal: "stop", user: { id: "u1", name: "Ada" } },
};

/** Outbound Linear and t3 calls, recorded. */
const fakes = (attachments: Routing["attachments"]) => {
  const calls: string[] = [];
  const linear: Linear = {
    activity: async (_id, content) => void calls.push(`${content.type}: ${content.body}`),
    addUrl: async () => {},
    routing: async () => ({ labels: [], attachments, project: null, team: { key: "ACC", label: null } }),
    attach: async () => {},
    detach: async () => {},
    removeLabel: async () => {},
    removeLink: async () => {},
    deleteLabel: async () => {},
  };
  const route = async () => {
    calls.push("route");
    throw new Error("a stop must not run the thread");
  };
  const t3 = {
    notify: async (id: string, message: string) => void calls.push(`queue ${id}: ${message}`),
    status: async () => "open" as const,
  };
  return { handle: handler({ linear, route, t3 }), calls };
};

describe("stop from Linear", () => {
  test("queues a stop message for the issue's thread and says so in Linear", async () => {
    const { handle, calls } = fakes([{ id: "a", url: link }]);
    await handle(stop);
    expect(calls).toEqual([
      "queue mcp:abc: Linear asked you to stop this work (issue ACC-12). Finish your current step, stop, and post a short status.",
      `response: Stop queued for the [T3 thread](${link}). It will finish its current step, stop and post a short status there.`,
    ]);
  });

  test("says there was nothing to stop when no thread works on the issue", async () => {
    const { handle, calls } = fakes([]);
    await handle(stop);
    expect(calls).toEqual(["response: No T3 thread works on this issue, so there was nothing to stop."]);
  });
});
