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

describe("replies to a mention", () => {
  const issue = { id: "issue-1", identifier: "ACC-12", title: "Fix focus ring", url: "https://linear.app/x/issue/ACC-12", team: { key: "ACC" } };
  const created: AgentSessionEvent = {
    type: "AgentSessionEvent",
    action: "created",
    webhookTimestamp: Date.now(),
    agentSession: { id: "session-1", issue, comment: { id: "c1", body: "@T3 the decision is made, add a hello comment" }, creator: { id: "u1", name: "Ada" } },
  };
  const prompted: AgentSessionEvent = {
    ...created,
    action: "prompted",
    agentActivity: { content: { type: "prompt", body: "and say thanks too" }, user: { id: "u1", name: "Ada" } },
  };

  type Run = { early?: string; final: { status: "completed" | "waiting" | "failed"; text: string } };

  /** A run that may reply early, then ends; records activities and the message the thread got. */
  const fakesFor = (run: Run) => {
    const calls: string[] = [];
    const sent: string[] = [];
    const linear: Linear = {
      activity: async (_id, content) => void calls.push(`${content.type}: ${content.body}`),
      addUrl: async () => {},
      routing: async () => ({ labels: [], attachments: [], project: null, team: { key: "ACC", label: null } }),
      attach: async () => {},
      detach: async () => {},
      removeLabel: async () => {},
      removeLink: async () => {},
      deleteLabel: async () => {},
    };
    const route: Parameters<typeof handler>[0]["route"] = async ({ compose, onThread, onReply }) => {
      const thread = { id: "mcp:abc", link };
      sent.push(compose({ fresh: false }));
      await onThread(thread);
      if (run.early) {
        await onReply(run.early);
        calls.push("…run still going…");
      }
      return { thread, reply: run.final };
    };
    const t3 = { notify: async () => {}, status: async () => "open" as const };
    return { handle: handler({ linear, route, t3 }), calls, sent };
  };

  test("the session's first message carries the work instruction; a follow-up doesn't", async () => {
    const first = fakesFor({ final: { status: "completed", text: "On it." } });
    await first.handle(created);
    expect(first.sent[0]).toContain("If a decision has already been made, do it without asking.");
    const followUp = fakesFor({ final: { status: "completed", text: "On it." } });
    await followUp.handle(prompted);
    expect(followUp.sent[0]).not.toContain("If a decision has already been made");
  });

  test("posts the first reply at once and closes the session with it, while the run goes on", async () => {
    const { handle, calls } = fakesFor({ early: "On it.", final: { status: "completed", text: "Added the hello comment to ACC-12." } });
    await handle(created);
    expect(calls).toEqual(["thought: Sending this to T3 Code…", "response: On it.", "…run still going…"]);
  });

  test("a run that ends with no reply text posts 'On it.'", async () => {
    const { handle, calls } = fakesFor({ final: { status: "completed", text: "" } });
    await handle(created);
    expect(calls).toEqual(["thought: Sending this to T3 Code…", "response: On it."]);
  });

  test("a substantive reply is passed through as the response", async () => {
    const result = "Opened PR #201 with the fix; it needs your review.";
    const { handle, calls } = fakesFor({ final: { status: "completed", text: result } });
    await handle(created);
    expect(calls.at(-1)).toBe(`response: ${result}`);
    expect(calls.filter((c) => c.startsWith("response"))).toHaveLength(1);
  });

  test("after an early reply, a failure or a question still ends the session on that activity", async () => {
    const failed = fakesFor({ early: "On it.", final: { status: "failed", text: "Provider error" } });
    await failed.handle(created);
    expect(failed.calls.at(-1)).toBe(`error: The T3 run failed: Provider error\n\n${link}`);
    const waiting = fakesFor({ early: "On it.", final: { status: "waiting", text: "" } });
    await waiting.handle(created);
    expect(waiting.calls.at(-1)).toBe(`elicitation: The thread is waiting for an answer in T3 Code: ${link}`);
  });
});
