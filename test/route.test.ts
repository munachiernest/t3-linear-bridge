import { describe, expect, test } from "bun:test";
import type { Issue } from "../src/event";
import type { Linear, Routing } from "../src/linear";
import { Refusal } from "../src/refusal";
import { router, threadFrom } from "../src/route";
import type { T3 } from "../src/t3";

const link = (id: string) => `https://app.t3.codes/threads/env/${encodeURIComponent(id)}`;

const issue = (team = "ACC"): Issue => ({
  id: "issue-1",
  identifier: `${team}-42`,
  title: "Fix the focus ring",
  description: "The composer has no focus ring.",
  url: `https://linear.app/accessibility-labs/issue/${team}-42`,
  team: { key: team },
});

const routing = (r: Partial<Routing> = {}): Routing => ({
  labels: [],
  attachments: [],
  project: null,
  team: { key: "ACC", thread: null },
  ...r,
});

const newId = "11111111-2222-3333-4444-555555555555";

/** Outbound Linear and t3 calls, recorded. */
const fakes = (r: Routing) => {
  const calls: string[] = [];
  const attachments = [...r.attachments];
  const linear: Linear = {
    activity: async () => {},
    addUrl: async () => {},
    routing: async () => ({ ...r, attachments: [...attachments] }),
    attach: async (issueId, thread) => {
      calls.push(`attach ${issueId} ${thread.id}`);
      attachments.push({ id: `att-${attachments.length}`, url: thread.link });
    },
    detach: async (id) => void calls.push(`detach ${id}`),
  };
  const t3: T3 = {
    start: async (project, title, message, onThread) => {
      calls.push(`start ${project.split("/").pop()} | ${title} | ${message}`);
      await onThread(newId);
      return { status: "completed", text: "started reply" };
    },
    send: async (id, message) => {
      calls.push(`send ${id} | ${message}`);
      return { status: "completed", text: "sent reply" };
    },
    notify: async () => {},
    show: async (id) => ({ title: `Thread ${id}`, link: link(id), settled: false }),
  };
  return { route: router({ linear, t3 }), calls };
};

/** Records the context each message is composed with. */
const compose = (context: { fresh: boolean; via?: { kind: string; name: string } }) =>
  context.via ? `via ${context.via.kind} ${context.via.name}` : context.fresh ? "with context" : "comment only";
const deliver = (route: ReturnType<typeof fakes>["route"], team = "ACC") =>
  route({ issue: issue(team), compose, onThread: async () => {} });

const project = { name: "Focus rings", links: [link("epic")] };
const team = { key: "ACC", thread: link("team") };
const attachments = [{ id: "att-0", url: link("own") }];

describe("threadFrom", () => {
  test("finds the T3 thread among links", () => {
    expect(threadFrom(["https://github.com/x/y/pull/1", link("own")])).toEqual({ id: "own", link: link("own") });
  });
  test("decodes ids with a prefix, as threads started from the CLI have", () => {
    const encoded = "https://app.t3.codes/threads/env/mcp%3Ab5a9d46c-5b06-4448-acb9-29cef10ef444";
    expect(threadFrom([encoded])).toEqual({ id: "mcp:b5a9d46c-5b06-4448-acb9-29cef10ef444", link: encoded });
  });
  test("ignores other links", () => {
    expect(threadFrom(["https://app.t3.codes/settings", "https://example.com"])).toBeUndefined();
  });
});

describe("router levels", () => {
  test("1. a T3 label overrides everything else, without touching the attachment", async () => {
    const { route, calls } = fakes(
      routing({ labels: [{ name: "Chief", description: link("label") }], attachments, project, team }),
    );
    const { thread } = await deliver(route);
    expect(thread.id).toBe("label");
    expect(calls).toEqual(["send label | with context"]);
  });

  test("2. the issue's own thread, reused for every later mention", async () => {
    const { route, calls } = fakes(routing({ attachments, project, team }));
    await deliver(route);
    await deliver(route);
    expect(calls).toEqual(["send own | comment only", "send own | comment only"]);
  });

  test("3. the project's epic thread, told it can hand the issue off", async () => {
    const { route, calls } = fakes(routing({ project, team }));
    await deliver(route);
    expect(calls).toEqual(["send epic | via epic Focus rings"]);
  });

  test("4. the team thread", async () => {
    const { route, calls } = fakes(routing({ project: { name: "Unclaimed", links: [] }, team }));
    await deliver(route);
    expect(calls).toEqual(["send team | via team ACC"]);
  });

  test('5. a new thread titled exactly "<identifier> <title>", which attaches itself', async () => {
    const { route, calls } = fakes(routing());
    const result = await deliver(route);
    expect(calls).toEqual([`start wave-like-demo | ACC-42 Fix the focus ring | with context`, `attach issue-1 ${newId}`]);
    expect(result.reply.text).toBe("started reply");
  });

  test("the new thread is the issue's thread from then on", async () => {
    const { route, calls } = fakes(routing());
    await deliver(route);
    await deliver(route);
    expect(calls.filter((c) => c.startsWith("start"))).toHaveLength(1);
    expect(calls.at(-1)).toBe(`send ${newId} | comment only`);
  });

  test("a second message during thread creation goes to the new thread", async () => {
    const { route, calls } = fakes(routing());
    await Promise.all([deliver(route), deliver(route)]);
    expect(calls.filter((c) => c.startsWith("start"))).toHaveLength(1);
    expect(calls).toContain(`send ${newId} | comment only`);
  });
});

describe("router refusals", () => {
  test("two T3 labels", async () => {
    const labels = [
      { name: "Chief", description: link("a") },
      { name: "SEO", description: link("b") },
    ];
    const { route, calls } = fakes(routing({ labels, attachments }));
    await expect(deliver(route)).rejects.toThrow('This issue has 2 T3 labels ("T3 › Chief", "T3 › SEO")');
    expect(calls).toEqual([]);
  });

  test("a T3 label without a thread link", async () => {
    for (const description of [null, "Chief of Staff", "https://app.t3.codes/settings"]) {
      const { route, calls } = fakes(routing({ labels: [{ name: "Chief", description }], attachments }));
      const sent = deliver(route);
      await expect(sent).rejects.toBeInstanceOf(Refusal);
      await expect(sent).rejects.toThrow('The label "T3 › Chief" has no T3 thread link');
      expect(calls).toEqual([]);
    }
  });

  test("a team with no project and no claims", async () => {
    const { route, calls } = fakes(routing({ team: { key: "OPS", thread: null } }));
    await expect(deliver(route, "OPS")).rejects.toThrow("No T3 project is set for Linear team OPS.");
    expect(calls).toEqual([]);
  });
});
