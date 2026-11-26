import { describe, expect, test } from "bun:test";
import type { IssueEvent } from "../src/event";
import type { Attachment, Label, Routing } from "../src/linear";
import { settler } from "../src/settle";

const link = "https://app.t3.codes/threads/env/mcp%3A6c2e592b-d8e8-4162-83b0-a3d3813d304f";
const threadId = "mcp:6c2e592b-d8e8-4162-83b0-a3d3813d304f";

const event = (stateType: string, updatedFrom: Record<string, unknown> | null = { stateId: "s-started" }): IssueEvent => ({
  type: "Issue",
  action: "update",
  webhookTimestamp: Date.now(),
  data: { id: "issue-1", identifier: "ACC-12", title: "Fix focus ring", state: { name: stateType === "completed" ? "Done" : "Canceled", type: stateType } },
  updatedFrom,
});

/** Outbound Linear and t3 calls, recorded. */
const fakes = (attachments: Attachment[], labels: Label[] = [], claims: Partial<Routing> = {}, settled = false) => {
  const calls: string[] = [];
  const settle = settler({
    linear: {
      routing: async (id) => {
        calls.push(`routing ${id}`);
        return { labels, attachments, project: null, team: { key: "ACC", label: null }, ...claims };
      },
    },
    t3: {
      notify: async (id, message) => void calls.push(`notify ${id} | ${message}`),
      show: async () => ({ title: "Thread", link, settled }),
    },
  });
  return { settle, calls };
};

describe("settler", () => {
  test("asks the issue's thread to settle when the issue moves to Done", async () => {
    const { settle, calls } = fakes([{ id: "a", url: link }]);
    await settle(event("completed"));
    expect(calls).toEqual([
      "routing issue-1",
      `notify ${threadId} | Linear issue ACC-12 (Fix focus ring) moved to Done.\n\nSettle this thread: call the T3 tool t3_thread_organize with action "settle" and no threadId. Do nothing else, and keep your reply to one line.`,
    ]);
  });

  test("settles on Canceled too, and only the issue's own thread, never a label override's", async () => {
    const other = "https://app.t3.codes/threads/env/label-thread";
    const { settle, calls } = fakes([{ id: "a", url: link }], [{ id: "l", name: "Chief", description: other }]);
    await settle(event("canceled"));
    expect(calls[1]).toStartWith(`notify ${threadId} | Linear issue ACC-12 (Fix focus ring) moved to Canceled.`);
  });

  test("never settles a thread that is the issue's epic or team thread", async () => {
    const asEpic = fakes([{ id: "a", url: link }], [], { project: { name: "Focus", links: [{ id: "pl", url: link }] } });
    await asEpic.settle(event("completed"));
    const asTeam = fakes([{ id: "a", url: link }], [], { team: { key: "ACC", label: { id: "tl", description: link } } });
    await asTeam.settle(event("completed"));
    expect([...asEpic.calls, ...asTeam.calls]).toEqual(["routing issue-1", "routing issue-1"]);
  });

  test("leaves the thread alone when the issue is reopened or edited without a state change", async () => {
    const { settle, calls } = fakes([{ id: "a", url: link }]);
    await settle(event("started"));
    await settle(event("unstarted"));
    await settle(event("completed", { title: "Old title" }));
    await settle(event("completed", null));
    expect(calls).toEqual([]);
  });

  test("skips a thread that is already settled, e.g. when Done becomes Canceled", async () => {
    const { settle, calls } = fakes([{ id: "a", url: link }], [], {}, true);
    await settle(event("canceled"));
    expect(calls).toEqual(["routing issue-1"]);
  });

  test("does nothing for an issue the bridge never routed", async () => {
    const { settle, calls } = fakes([{ id: "a", url: "https://github.com/x/y/pull/1" }]);
    await settle(event("completed"));
    expect(calls).toEqual(["routing issue-1"]);
  });
});
