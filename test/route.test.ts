import { describe, expect, test } from "bun:test";
import type { Issue } from "../src/event";
import type { Label, Linear } from "../src/linear";
import { Refusal } from "../src/refusal";
import { router, threadFrom } from "../src/route";
import type { T3 } from "../src/t3";

const threadId = "4153fd92-55b2-4cc3-a63d-898404430c27";
const link = `https://app.t3.codes/threads/2e74c845-af9c-460d-9eb6-ed7080a544ac/${threadId}`;

const issue = (team = "ACC"): Issue => ({
  id: "issue-1",
  identifier: `${team}-42`,
  title: "Fix the focus ring",
  description: "The composer has no focus ring.",
  url: `https://linear.app/accessibility-labs/issue/${team}-42`,
  team: { key: team },
});

/** Outbound Linear and t3 calls, recorded. The issue starts with these attachment URLs and labels. */
const fakes = (urls: string[], labels: Label[] = []) => {
  const calls: string[] = [];
  let attachments = urls.map((url, n) => ({ id: `att-${n}`, url }));
  const linear: Linear = {
    activity: async () => {},
    addUrl: async () => {},
    routing: async () => ({ labels, attachments }),
    attach: async (issueId, thread) => {
      calls.push(`attach ${issueId} ${thread.id} ${thread.link}`);
      attachments = [...attachments, { id: `att-${attachments.length}`, url: thread.link }];
    },
    detach: async (id) => {
      calls.push(`detach ${id}`);
      attachments = attachments.filter((a) => a.id !== id);
    },
  };
  const t3: T3 = {
    start: async (project, title, message, onThread) => {
      calls.push(`start ${project} | ${title} | ${message}`);
      await onThread("11111111-2222-3333-4444-555555555555");
      return { status: "completed", text: "started reply" };
    },
    send: async (id, message) => {
      calls.push(`send ${id} | ${message}`);
      return { status: "completed", text: "sent reply" };
    },
    link: async (id) => `https://app.t3.codes/threads/env/${id}`,
  };
  return { linear, t3, calls };
};

const compose = (fresh: boolean) => (fresh ? "with context" : "comment only");
const labelId = "mcp:9f0c2a7e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const labelLink = `https://app.t3.codes/threads/env/mcp%3A9f0c2a7e-1b2c-4d5e-8f90-a1b2c3d4e5f6`;
const chief: Label = { name: "Chief of Staff", description: labelLink };

describe("threadFrom", () => {
  test("finds the T3 thread among the issue's attachments", () => {
    const urls = ["https://github.com/thea11ylabs/wave-like-demo/pull/188", link];
    expect(threadFrom(urls)).toEqual({ id: threadId, link });
  });
  test("decodes ids with a prefix, as threads started from the CLI have", () => {
    const encoded = "https://app.t3.codes/threads/env/mcp%3Ab5a9d46c-5b06-4448-acb9-29cef10ef444";
    expect(threadFrom([encoded])).toEqual({ id: "mcp:b5a9d46c-5b06-4448-acb9-29cef10ef444", link: encoded });
  });

  test("ignores other links", () => {
    expect(threadFrom(["https://app.t3.codes/settings", "https://example.com"])).toBeUndefined();
  });
});

describe("router", () => {
  test("sends to the attached thread when the issue has one", async () => {
    const { linear, t3, calls } = fakes(["https://github.com/x/y/pull/1", link]);
    const seen: string[] = [];
    const result = await router({ linear, t3 })({
      issue: issue(),
      compose: (fresh) => (fresh ? "with context" : "comment only"),
      onThread: async (t) => void seen.push(t.id),
    });
    expect(calls).toEqual([`send ${threadId} | comment only`]);
    expect(result).toEqual({ thread: { id: threadId, link }, reply: { status: "completed", text: "sent reply" } });
    expect(seen).toEqual([threadId]);
  });

  test("starts a thread in the team's project and attaches it when there is none", async () => {
    const { linear, t3, calls } = fakes([]);
    const result = await router({ linear, t3 })({
      issue: issue(),
      compose: (fresh) => (fresh ? "with context" : "comment only"),
      onThread: async () => {},
    });
    const id = "11111111-2222-3333-4444-555555555555";
    expect(calls).toEqual([
      expect.stringMatching(/^start .*\/Documents\/Github\/wave-like-demo \| ACC-42 Fix the focus ring \| with context$/),
      `attach issue-1 ${id} https://app.t3.codes/threads/env/${id}`,
    ]);
    expect(result.thread.id).toBe(id);
    expect(result.reply.text).toBe("started reply");
  });

  test("a second message during thread creation goes to the new thread", async () => {
    const { linear, t3, calls } = fakes([]);
    const route = router({ linear, t3 });
    const args = { issue: issue(), compose: (f: boolean) => (f ? "first" : "second"), onThread: async () => {} };
    await Promise.all([route(args), route(args)]);
    expect(calls.filter((c) => c.startsWith("start"))).toHaveLength(1);
    expect(calls).toContain("send 11111111-2222-3333-4444-555555555555 | second");
  });

  test("fails clearly for a team with no T3 project", async () => {
    const { linear, t3, calls } = fakes([]);
    const route = router({ linear, t3 });
    await expect(
      route({ issue: issue("OPS"), compose: () => "x", onThread: async () => {} }),
    ).rejects.toThrow("No T3 project is set for Linear team OPS.");
    expect(calls).toEqual([]);
  });
});

describe("router with a T3 label", () => {
  test("sends to the label's thread and attaches it", async () => {
    const { linear, t3, calls } = fakes(["https://github.com/x/y/pull/1"], [chief]);
    const seen: string[] = [];
    const result = await router({ linear, t3 })({ issue: issue(), compose, onThread: async (t) => void seen.push(t.id) });
    expect(calls).toEqual([`attach issue-1 ${labelId} ${labelLink}`, `send ${labelId} | with context`]);
    expect(result.thread).toEqual({ id: labelId, link: labelLink });
    expect(seen).toEqual([labelId]);
  });

  test("overrides the attached thread and replaces its attachment", async () => {
    const { linear, t3, calls } = fakes(["https://github.com/x/y/pull/1", link], [chief]);
    await router({ linear, t3 })({ issue: issue(), compose, onThread: async () => {} });
    expect(calls).toEqual([
      "detach att-1",
      `attach issue-1 ${labelId} ${labelLink}`,
      `send ${labelId} | with context`,
    ]);
  });

  test("leaves the attachment alone when it already matches the label", async () => {
    const { linear, t3, calls } = fakes([labelLink], [chief]);
    await router({ linear, t3 })({ issue: issue(), compose, onThread: async () => {} });
    expect(calls).toEqual([`send ${labelId} | comment only`]);
  });

  test("refuses a label whose description isn't a thread link", async () => {
    for (const description of [null, "Chief of Staff thread", "https://app.t3.codes/settings"]) {
      const { linear, t3, calls } = fakes([link], [{ name: "Chief of Staff", description }]);
      const sent = router({ linear, t3 })({ issue: issue(), compose, onThread: async () => {} });
      await expect(sent).rejects.toBeInstanceOf(Refusal);
      await expect(sent).rejects.toThrow('The label "T3 › Chief of Staff" has no T3 thread link');
      expect(calls).toEqual([]);
    }
  });

  test("refuses two T3 labels without picking one", async () => {
    const other: Label = { name: "SEO", description: link };
    const { linear, t3, calls } = fakes([link], [chief, other]);
    const sent = router({ linear, t3 })({ issue: issue(), compose, onThread: async () => {} });
    await expect(sent).rejects.toThrow('This issue has 2 T3 labels ("T3 › Chief of Staff", "T3 › SEO")');
    expect(calls).toEqual([]);
  });
});
