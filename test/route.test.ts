import { describe, expect, test } from "bun:test";
import type { Issue } from "../src/event";
import type { Linear, Routing } from "../src/linear";
import { Refusal } from "../src/refusal";
import { router, threadFrom } from "../src/route";
import { toThread } from "../src/message";
import type { Sent } from "../src/sent";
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
  team: { key: "ACC", label: null },
  ...r,
});

const newId = "11111111-2222-3333-4444-555555555555";
type State = "open" | "archived" | "deleted";

/** Outbound Linear and t3 calls, recorded. Threads not in `states` are open. */
const fakes = (r: Routing, states: Record<string, State | Error> = {}, failSend?: Error) => {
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
    detach: async (id) => {
      calls.push(`detach ${id}`);
      attachments.splice(attachments.findIndex((a) => a.id === id), 1);
    },
    removeLabel: async (issueId, labelId) => void calls.push(`removeLabel ${issueId} ${labelId}`),
    removeLink: async (id) => void calls.push(`removeLink ${id}`),
    deleteLabel: async (id) => void calls.push(`deleteLabel ${id}`),
  };
  const t3: T3 = {
    start: async (project, title, message, onThread) => {
      calls.push(`start ${project.root.split("/").pop()} from ${project.base} | ${title} | ${message}`);
      await onThread(newId);
      return { status: "completed", text: "started reply" };
    },
    send: async (id, message) => {
      if (failSend) throw failSend;
      calls.push(`send ${id} | ${message}`);
      return { status: "completed", text: "sent reply" };
    },
    notify: async () => {},
    show: async (id) => ({ title: `Thread ${id}`, link: link(id), settled: false }),
    status: async (id) => {
      const state = states[id] ?? "open";
      if (state instanceof Error) throw state;
      return state;
    },
  };
  const notes: string[] = [];
  const sentKeys = new Set<string>();
  const sent: Sent = {
    has: async (t, i) => sentKeys.has(`${t} ${i}`),
    add: async (t, i) => void sentKeys.add(`${t} ${i}`),
    remove: async (t, i) => void sentKeys.delete(`${t} ${i}`),
  };
  return { route: router({ linear, t3, sent }), calls, notes, sentKeys };
};

/** Records the context each message is composed with. */
const compose = (context: { first: boolean; via?: { kind: string; name: string } }) =>
  `${context.first ? "with context" : "comment only"}${context.via ? ` via ${context.via.kind} ${context.via.name}` : ""}`;
const deliver = (f: ReturnType<typeof fakes>, team = "ACC") =>
  f.route({ issue: issue(team), compose, onThread: async () => {}, note: async (t) => void f.notes.push(t), onReply: async () => {} });

const project = { name: "Focus rings", links: [{ id: "link-epic", url: link("epic") }] };
const team = { key: "ACC", label: { id: "label-team", description: link("team") } };
const attachments = [{ id: "att-0", url: link("own") }];
const chief = { id: "label-chief", name: "Chief", description: link("label") };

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
    const f = fakes(routing({ labels: [chief], attachments, project, team }));
    const { thread } = await deliver(f);
    expect(thread.id).toBe("label");
    expect(f.calls).toEqual(["send label | with context"]);
  });

  test("2. the issue's own thread, reused for every later mention", async () => {
    const f = fakes(routing({ attachments, project, team }));
    await deliver(f);
    await deliver(f);
    expect(f.calls).toEqual(["send own | with context", "send own | comment only"]);
  });

  test("3. the project's epic thread, told it can hand the issue off", async () => {
    const f = fakes(routing({ project, team }));
    await deliver(f);
    expect(f.calls).toEqual(["send epic | with context via epic Focus rings"]);
  });

  test("4. the team thread, also for an issue with no project", async () => {
    const f = fakes(routing({ project: null, team }));
    await deliver(f);
    expect(f.calls).toEqual(["send team | with context via team ACC"]);
  });

  test('5. a new thread titled exactly "<identifier> <title>", which attaches itself', async () => {
    const f = fakes(routing());
    const result = await deliver(f);
    expect(f.calls).toEqual([`start wave-like-demo from origin/main | ACC-42 Fix the focus ring | with context`, `attach issue-1 ${newId}`]);
    expect(result.reply.text).toBe("started reply");
  });

  test("the new thread is the issue's thread from then on", async () => {
    const f = fakes(routing());
    await deliver(f);
    await deliver(f);
    expect(f.calls.filter((c) => c.startsWith("start"))).toHaveLength(1);
    expect(f.calls.at(-1)).toBe(`send ${newId} | comment only`);
  });

  test("a second message during thread creation goes to the new thread", async () => {
    const f = fakes(routing());
    await Promise.all([deliver(f), deliver(f)]);
    expect(f.calls.filter((c) => c.startsWith("start"))).toHaveLength(1);
    expect(f.calls).toContain(`send ${newId} | comment only`);
  });
});

describe("context is sent once per thread and issue", () => {
  test("the second mention carries only the commenter and the comment", async () => {
    const f = fakes(routing({ attachments }));
    const mention = (comment: string) =>
      f.route({
        issue: issue(),
        compose: (context) => toThread({ who: "Ada", issue: issue(), comment, ...context }),
        onThread: async () => {},
        note: async () => {},
        onReply: async () => {},
      });
    await mention("add a hello comment");
    await mention("and say thanks too");
    const [firstMessage, second] = f.calls.map((c) => c.replace(/^send own \| /, ""));
    expect(firstMessage).toContain("https://linear.app/accessibility-labs/issue/ACC-42");
    expect(firstMessage).toContain("Your reply is posted to the Linear issue");
    expect(second).toBe("Ada commented on Linear issue ACC-42: Fix the focus ring\n\nComment:\nand say thanks too");
  });

  test("a mention during a long run doesn't repeat the context, and a failed send doesn't count as sent", async () => {
    const f = fakes(routing({ attachments }));
    await Promise.all([deliver(f), deliver(f)]);
    expect(f.calls).toEqual(["send own | with context", "send own | comment only"]);

    const failing = fakes(routing({ attachments }), {}, new Error("t3 thread send: server gone"));
    await expect(deliver(failing)).rejects.toThrow("server gone");
    expect(failing.sentKeys.size).toBe(0);
  });

  test("a different issue sent to the same thread gets its own context", async () => {
    const f = fakes(routing({ attachments }));
    await deliver(f);
    await f.route({ issue: { ...issue(), id: "issue-2", identifier: "ACC-43" }, compose, onThread: async () => {}, note: async () => {}, onReply: async () => {} });
    expect(f.calls).toEqual(["send own | with context", "send own | with context"]);
  });
});

describe("dead claims", () => {
  test("a deleted issue thread: its link is removed, the person is told, and routing goes on", async () => {
    const f = fakes(routing({ attachments, project: null, team: { key: "ACC", label: null } }), { own: "deleted" });
    const { thread } = await deliver(f);
    expect(f.calls).toEqual([
      "detach att-0",
      `start wave-like-demo from origin/main | ACC-42 Fix the focus ring | with context`,
      `attach issue-1 ${newId}`,
    ]);
    expect(thread.id).toBe(newId);
    expect(f.notes).toEqual(["This issue's T3 thread was deleted, so its link was removed."]);
  });

  test("an archived issue thread counts as dead too, since T3 won't take messages for it", async () => {
    const f = fakes(routing({ attachments, project, team }), { own: "archived" });
    await deliver(f);
    expect(f.calls).toEqual(["detach att-0", "send epic | with context via epic Focus rings"]);
    expect(f.notes).toEqual(["This issue's T3 thread was archived, so its link was removed."]);
  });

  test("a deleted epic thread: its project link is removed and the team thread takes the issue", async () => {
    const f = fakes(routing({ project, team }), { epic: "deleted" });
    await deliver(f);
    expect(f.calls).toEqual(["removeLink link-epic", "send team | with context via team ACC"]);
    expect(f.notes).toEqual(['The epic thread for the project "Focus rings" was deleted, so its link was removed from the project.']);
  });

  test("a dead label and a dead team thread are dropped the same way, one note each", async () => {
    const f = fakes(routing({ labels: [chief], team }), { label: "deleted", team: "archived" });
    await deliver(f);
    expect(f.calls).toEqual([
      "removeLabel issue-1 label-chief",
      "deleteLabel label-team",
      `start wave-like-demo from origin/main | ACC-42 Fix the focus ring | with context`,
      `attach issue-1 ${newId}`,
    ]);
    expect(f.notes).toEqual([
      'The label "T3 › Chief" pointed at a deleted T3 thread, so it was taken off this issue.',
      'The ACC team thread was archived, so its "T3 team thread" label was removed.',
    ]);
  });

  test("any other failure is reported, and no claim is dropped", async () => {
    const f = fakes(routing({ attachments, team }), { own: new Error("t3 thread show: Could not reach the T3 Code server") });
    await expect(deliver(f)).rejects.toThrow("Could not reach the T3 Code server");
    expect(f.calls).toEqual([]);
    expect(f.notes).toEqual([]);
  });
});

describe("router refusals", () => {
  test("two T3 labels", async () => {
    const labels = [chief, { id: "label-seo", name: "SEO", description: link("b") }];
    const f = fakes(routing({ labels, attachments }));
    await expect(deliver(f)).rejects.toThrow('This issue has 2 T3 labels ("T3 › Chief", "T3 › SEO")');
    expect(f.calls).toEqual([]);
  });

  test("a T3 label without a thread link", async () => {
    for (const description of [null, "Chief of Staff", "https://app.t3.codes/settings"]) {
      const f = fakes(routing({ labels: [{ id: "l", name: "Chief", description }], attachments }));
      const sent = deliver(f);
      await expect(sent).rejects.toBeInstanceOf(Refusal);
      await expect(sent).rejects.toThrow('The label "T3 › Chief" has no T3 thread link');
      expect(f.calls).toEqual([]);
    }
  });

  test("a team with no project and no claims", async () => {
    const f = fakes(routing({ team: { key: "OPS", label: null } }));
    await expect(deliver(f, "OPS")).rejects.toThrow("No T3 project is set for Linear team OPS.");
    expect(f.calls).toEqual([]);
  });
});
