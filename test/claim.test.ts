import { describe, expect, test } from "bun:test";
import type { ClaimApi, Link, Named } from "../src/claim/linear";
import { claimEpic, claimIssues, claimTeam, labelThread } from "../src/claim/run";
import { Refusal } from "../src/refusal";

const threadId = "mcp:9f0c2a7e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const link = "https://app.t3.codes/threads/env/mcp%3A9f0c2a7e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const older = "https://app.t3.codes/threads/env/older";
const env = { T3CODE_THREAD_ID: threadId };

type State = {
  children?: Named[];
  issue?: Awaited<ReturnType<ClaimApi["issue"]>>;
  links?: Link[];
  teamLabel?: Named | null;
};

/** Outbound Linear and t3 calls, recorded. */
const fakes = (state: State = {}) => {
  const calls: string[] = [];
  const api: ClaimApi = {
    group: async () => ({ id: "group-t3", children: state.children ?? [] }),
    createLabel: async (input) => void calls.push(`createLabel ${JSON.stringify(input)}`),
    updateLabel: async (id, input) => void calls.push(`updateLabel ${id} ${JSON.stringify(input)}`),
    issue: async (identifier) => state.issue ?? { id: `issue-${identifier}`, attachments: [], labels: [] },
    setLabels: async (id, ids) => void calls.push(`setLabels ${id} ${ids.join(",")}`),
    attach: async (id, thread) => void calls.push(`attach ${id} ${thread.id}`),
    detach: async (id) => void calls.push(`detach ${id}`),
    project: async () => ({ id: "project-1", name: "Focus rings", links: state.links ?? [] }),
    addLink: async (id, url) => void calls.push(`addLink ${id} ${url}`),
    removeLink: async (id) => void calls.push(`removeLink ${id}`),
    team: async () => ({ id: "team-acc", label: state.teamLabel ?? null }),
  };
  const t3 = { show: async () => ({ title: "Chief of Staff", link, settled: false }) };
  return { deps: { api, t3 }, calls };
};

describe("labelThread", () => {
  test("creates the thread's label with its link in the description", async () => {
    const { deps, calls } = fakes({ children: [{ id: "x", name: "SEO", description: older }] });
    expect(await labelThread(deps, env)).toBe("T3 › Chief of Staff");
    expect(calls).toEqual([`createLabel ${JSON.stringify({ name: "Chief of Staff", description: link, parentId: "group-t3" })}`]);
  });

  test("reuses the label with this thread's link, and renames it when the title changed", async () => {
    const same = fakes({ children: [{ id: "l1", name: "Chief of Staff", description: link }] });
    await labelThread(same.deps, env);
    expect(same.calls).toEqual([]);
    const renamed = fakes({ children: [{ id: "l1", name: "Old title", description: link }] });
    await labelThread(renamed.deps, env);
    expect(renamed.calls).toEqual([`updateLabel l1 ${JSON.stringify({ name: "Chief of Staff" })}`]);
  });
});

describe("claims replace older ones", () => {
  test("issue: this thread replaces the old thread attachment, and a T3 label override comes off", async () => {
    const { deps, calls } = fakes({
      issue: {
        id: "issue-1",
        attachments: [
          { id: "pr", url: "https://github.com/x/y/pull/1" },
          { id: "old", url: older },
        ],
        labels: [
          { id: "bug", parentId: null },
          { id: "override", parentId: "group-t3" },
        ],
      },
    });
    expect(await claimIssues(deps, env, ["ACC-12"])).toBe('"Chief of Staff" now owns ACC-12.');
    expect(calls).toEqual(["detach old", `attach issue-1 ${threadId}`, "setLabels issue-1 bug"]);
  });

  test("issue: claiming again changes nothing", async () => {
    const { deps, calls } = fakes({
      issue: { id: "issue-1", attachments: [{ id: "mine", url: link }], labels: [{ id: "bug", parentId: null }] },
    });
    await claimIssues(deps, env, ["ACC-12"]);
    expect(calls).toEqual([]);
  });

  test("epic: this thread's link replaces the project's old epic thread link", async () => {
    const { deps, calls } = fakes({ links: [{ id: "link-old", url: older }] });
    expect(await claimEpic(deps, env, "Focus rings")).toBe('"Chief of Staff" is now the epic thread for the project "Focus rings".');
    expect(calls).toEqual(["removeLink link-old", `addLink project-1 ${link}`]);
  });

  test("team: creates the team's label, or points the existing one at this thread", async () => {
    const created = fakes();
    expect(await claimTeam(created.deps, env, "ACC")).toBe('"Chief of Staff" is now the ACC team thread.');
    expect(created.calls).toEqual([`createLabel ${JSON.stringify({ name: "T3 team thread", description: link, teamId: "team-acc" })}`]);
    const replaced = fakes({ teamLabel: { id: "tl", name: "T3 team thread", description: older } });
    await claimTeam(replaced.deps, env, "ACC");
    expect(replaced.calls).toEqual([`updateLabel tl ${JSON.stringify({ description: link })}`]);
  });

  test("every command fails in one line outside a T3 thread, before calling anything", async () => {
    const { deps, calls } = fakes();
    for (const run of [
      () => labelThread(deps, {}),
      () => claimIssues(deps, {}, ["ACC-12"]),
      () => claimEpic(deps, {}, "Focus rings"),
      () => claimTeam(deps, {}, "ACC"),
    ]) {
      await expect(run()).rejects.toBeInstanceOf(Refusal);
      await expect(run()).rejects.toThrow("run this inside a T3 thread (T3CODE_THREAD_ID isn't set).");
    }
    expect(calls).toEqual([]);
  });
});
