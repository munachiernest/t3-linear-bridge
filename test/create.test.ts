import { describe, expect, test } from "bun:test";
import type { ClaimApi } from "../src/claim/linear";
import { parse } from "../src/create/cli";
import type { CreateApi } from "../src/create/linear";
import { createEpic, createTask } from "../src/create/run";
import { Refusal } from "../src/refusal";

const threadId = "mcp:9f0c2a7e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const link = "https://app.t3.codes/threads/env/mcp%3A9f0c2a7e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const env = { T3CODE_THREAD_ID: threadId };

/** Linear (create and claim) mocked, with calls recorded. */
const fakes = () => {
  const calls: string[] = [];
  const api: CreateApi = {
    team: async (key) => ({
      id: `team-${key}`,
      states: [
        { id: "s-backlog", name: "Backlog", type: "backlog", position: 0 },
        { id: "s-todo", name: "Todo", type: "unstarted", position: 1 },
        { id: "s-doing", name: "In Progress", type: "started", position: 2 },
        { id: "s-review", name: "In Review", type: "started", position: 3 },
      ],
    }),
    createIssue: async (input) => {
      calls.push(`createIssue ${JSON.stringify(input)}`);
      return { id: "issue-50", identifier: "ACC-50", url: "https://linear.app/x/issue/ACC-50/fix" };
    },
    createProject: async (input) => {
      calls.push(`createProject ${JSON.stringify(input)}`);
      return { id: "11111111-2222-3333-4444-555555555555", url: "https://linear.app/x/project/focus-rings" };
    },
  };
  const claims: ClaimApi = {
    group: async () => ({ id: "group-t3", children: [] }),
    createLabel: async () => {},
    updateLabel: async () => {},
    issue: async (identifier) => ({ id: `id-${identifier}`, attachments: [], labels: [] }),
    setLabels: async () => {},
    attach: async (issueId, thread) => void calls.push(`attach ${issueId} ${thread.id}`),
    detach: async () => {},
    project: async (nameOrId) => {
      calls.push(`project ${nameOrId}`);
      return { id: nameOrId.includes("-") ? nameOrId : "project-focus", name: "Focus rings", links: [] };
    },
    addLink: async (projectId, url) => void calls.push(`addLink ${projectId} ${url}`),
    removeLink: async () => {},
    team: async () => ({ id: "team-ACC", label: null }),
  };
  const t3 = { show: async () => ({ title: "Chief of Staff", link, settled: false }) };
  const sent = { add: async (t: string, i: string) => void calls.push(`sent ${t} ${i}`) };
  return { deps: { api, claims, t3, sent }, calls };
};

describe("t3-linear-task", () => {
  test("creates the issue in Todo with the source thread, goal and done line, then claims it", async () => {
    const { deps, calls } = fakes();
    const out = await createTask(deps, env, { title: "Fix the focus ring", goal: "Keyboard users lose their place.", done: "Focus is visible on every control.", team: "ACC", start: false });
    expect(out).toBe("ACC-50 https://linear.app/x/issue/ACC-50/fix");
    expect(calls).toEqual([
      `createIssue ${JSON.stringify({
        teamId: "team-ACC",
        title: "Fix the focus ring",
        description: `Source thread: [Chief of Staff](${link})\n\nKeyboard users lose their place.\n\nDone when: Focus is visible on every control.`,
        stateId: "s-todo",
      })}`,
      `attach id-ACC-50 ${threadId}`,
      `sent ${threadId} issue-50`,
    ]);
  });

  test("puts the issue in an epic and, with --start, In Progress", async () => {
    const { deps, calls } = fakes();
    await createTask(deps, env, { title: "Fix it", epic: "Focus rings", team: "ACC", start: true });
    expect(calls[0]).toBe("project Focus rings");
    expect(JSON.parse(calls[1]!.replace(/^createIssue /, ""))).toMatchObject({ stateId: "s-doing", projectId: "project-focus" });
  });

  test("fails in one line outside a T3 thread, creating nothing", async () => {
    const { deps, calls } = fakes();
    const run = createTask(deps, {}, { title: "Fix it", team: "ACC", start: false });
    await expect(run).rejects.toBeInstanceOf(Refusal);
    await expect(run).rejects.toThrow("run this inside a T3 thread (T3CODE_THREAD_ID isn't set).");
    await expect(createEpic(deps, {}, { name: "Focus rings", team: "ACC" })).rejects.toThrow("T3CODE_THREAD_ID isn't set");
    expect(calls).toEqual([]);
  });
});

describe("t3-linear-epic", () => {
  test("creates the project with the summary and claims this thread as its epic thread", async () => {
    const { deps, calls } = fakes();
    const out = await createEpic(deps, env, { name: "Focus rings", summary: "Every control shows where focus is.", team: "ACC" });
    expect(out).toBe("https://linear.app/x/project/focus-rings");
    expect(calls).toEqual([
      `createProject ${JSON.stringify({
        teamId: "team-ACC",
        name: "Focus rings",
        description: "Every control shows where focus is.",
        content: `Every control shows where focus is.\n\nEpic thread: [Chief of Staff](${link})`,
      })}`,
      "project 11111111-2222-3333-4444-555555555555",
      `addLink 11111111-2222-3333-4444-555555555555 ${link}`,
    ]);
  });

  test("a long summary is cut for the short description and kept whole in the overview", async () => {
    const { deps, calls } = fakes();
    await createEpic(deps, env, { name: "Long", summary: "word ".repeat(80).trim(), team: "ACC" });
    const input = JSON.parse(calls[0]!.replace(/^createProject /, ""));
    expect(input.description.length).toBe(255);
    expect(input.description.endsWith("…")).toBe(true);
    expect(input.content.startsWith("word ".repeat(80).trim())).toBe(true);
  });
});

describe("argument parsing", () => {
  test("separates the title from valued options and switches", () => {
    expect(parse(["Fix it", "--done", "it works", "--start"], ["done"], ["start"])).toEqual({ words: ["Fix it"], flags: { done: "it works", start: true } });
    expect(() => parse(["x", "--bogus"], ["done"])).toThrow("unknown or incomplete option --bogus");
    expect(() => parse(["x", "--done"], ["done"])).toThrow("unknown or incomplete option --done");
  });
});
