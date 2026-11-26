import { describe, expect, test } from "bun:test";
import { check, type Deps } from "../src/fit/check";
import type { Decide } from "../src/fit/decide";
import type { FitLinear, Task } from "../src/fit/linear";
import { line, redact } from "../src/fit/trace";

const link = "https://app.t3.codes/threads/env/mcp%3Ahere";
const task = (id: string, title: string, thread: string | null = null): Task => ({
  id,
  title,
  team: "ACC",
  project: "Scanner",
  description: `${title}, in more words.`,
  thread,
});
const own = task("ACC-12", "Fix focus ring", link);
const other = task("ACC-27", "Cut false positives in the AI scan", "https://app.t3.codes/threads/env/mcp%3Afp");
const unthreaded = task("ACC-30", "AI scan decisions");
const elsewhere = { ...task("NON-3", "Grant draft"), team: "NON" };

const prompt = "please make the AI scan report fewer false positives on buttons";
const input = { prompt, threadId: "mcp:here", cwd: "/repo" };
const settings = { mode: "route" as const, threshold: 0.75, budgetMs: 200, minWords: 6, candidates: 8 };

/** Linear and Decision are mocked; the thread link and the cwd team are local lookups. */
const deps = (probabilities: Record<string, number>, overrides: Partial<Deps> = {}) => {
  const calls: string[] = [];
  const linear: FitLinear = {
    overview: async () => {
      calls.push("overview");
      return { matches: [own, other, unthreaded, elsewhere], teamClaims: [], epicClaims: [] };
    },
    task: async (url) => {
      calls.push(`task ${url}`);
      return own;
    },
  };
  const decide: Decide = async (_state, options) => {
    calls.push(`decide ${Object.keys(options).join(",")}`);
    return probabilities;
  };
  return {
    calls,
    deps: {
      linear,
      decide,
      link: async () => link,
      teamOf: async () => "ACC",
      ...overrides,
    } satisfies Deps,
  };
};

describe("fit check", () => {
  test("does nothing outside a T3 thread", async () => {
    const { deps: d, calls } = deps({});
    expect(await check({ ...input, threadId: undefined }, d, settings)).toEqual({});
    expect(calls).toEqual([]);
  });

  test("skips short prompts and slash commands without calling anything", async () => {
    const { deps: d, calls } = deps({});
    const short = await check({ ...input, prompt: "fix the focus ring" }, d, settings);
    const slash = await check({ ...input, prompt: "/code-review high please look at all of it" }, d, settings);
    expect([short.trace?.action, short.trace?.reason, slash.trace?.reason]).toEqual(["skipped", "short prompt", "slash command"]);
    expect(short.context).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test("stays when 'here' wins, offering only same-team candidates other than this thread's task", async () => {
    const { deps: d, calls } = deps({ here: 0.9, "ACC-27": 0.05, "ACC-30": 0.02, none: 0.03 });
    const result = await check(input, d, settings);
    expect(result.context).toBeUndefined();
    expect(result.trace).toMatchObject({
      action: "stay",
      choice: "here",
      task: { id: "ACC-12", title: "Fix focus ring" },
      team: "ACC",
      candidates: [
        { id: "ACC-27", title: "Cut false positives in the AI scan" },
        { id: "ACC-30", title: "AI scan decisions" },
      ],
    });
    expect(calls).toContain("decide here,ACC-27,ACC-30,none");
  });

  test("routes to a candidate at p >= 0.75, pointing at its thread", async () => {
    const { deps: d } = deps({ here: 0.1, "ACC-27": 0.85, "ACC-30": 0.02, none: 0.03 });
    const result = await check(input, d, settings);
    expect(result.trace?.action).toBe("routed");
    expect(result.context).toBe(
      "This prompt fits ACC-27 Cut false positives in the AI scan better (p=0.85); its thread is https://app.t3.codes/threads/env/mcp%3Afp. Queue the work there with t3_thread_send and reply in one line: 'Being worked on here: https://app.t3.codes/threads/env/mcp%3Afp'.",
    );
  });

  test("a better-fitting issue with no thread is done here and claimed", async () => {
    const { deps: d } = deps({ here: 0.05, "ACC-27": 0.05, "ACC-30": 0.8, none: 0.1 });
    const result = await check(input, d, settings);
    expect(result.context).toBe(
      "This prompt fits ACC-30 AI scan decisions better (p=0.80), and that issue has no thread yet. Do it here and claim it with `t3-linear-label ACC-30`.",
    );
  });

  test("stays below 0.75, even when the candidate is the top choice", async () => {
    const { deps: d } = deps({ here: 0.2, "ACC-27": 0.74, "ACC-30": 0.01, none: 0.05 });
    const result = await check(input, d, settings);
    expect(result.context).toBeUndefined();
    expect(result.trace).toMatchObject({ action: "stay", choice: "ACC-27" });
  });

  test("shadow mode logs the route it would take and adds nothing", async () => {
    const { deps: d } = deps({ here: 0.1, "ACC-27": 0.85, none: 0.05 });
    const result = await check(input, d, { ...settings, mode: "shadow" });
    expect(result.context).toBeUndefined();
    expect(result.trace).toMatchObject({ action: "would-route", reason: "ACC-27 p=0.85", mode: "shadow" });
  });

  test("fails open past the time budget: no context, the timeout is traced", async () => {
    const slow: Decide = (_s, _o, signal) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ "ACC-27": 0.99 }), 1000);
        signal.addEventListener("abort", () => {
          clearTimeout(t);
          reject(new Error("aborted"));
        });
      });
    const { deps: d } = deps({}, { decide: slow });
    const started = performance.now();
    const result = await check(input, d, settings);
    expect(performance.now() - started).toBeLessThan(400);
    expect(result.context).toBeUndefined();
    expect(result.trace).toMatchObject({ action: "error", reason: "timed out after 200ms" });
  });

  test("fails open on an error from Linear or Decision", async () => {
    const { deps: d } = deps({}, { decide: async () => { throw new Error("Decision 429: slow down"); } });
    const result = await check(input, d, settings);
    expect(result.context).toBeUndefined();
    expect(result.trace).toMatchObject({ action: "error", reason: "Decision 429: slow down" });
  });

  test("uses the cwd's team when the thread has no task, and notes the thread's claims", async () => {
    const { deps: d } = deps({ here: 0.9, none: 0.1 }, {
      linear: {
        overview: async () => ({
          matches: [other],
          teamClaims: [{ team: "ACC", link }],
          epicClaims: [{ project: "Scanner", link }, { project: "Other", link: "https://app.t3.codes/threads/env/x" }],
        }),
        task: async () => null,
      },
      teamOf: async () => null,
    });
    const result = await check(input, d, settings);
    expect(result.trace).toMatchObject({ task: null, team: "ACC", claims: { epics: ["Scanner"], teams: ["ACC"] }, action: "stay" });
  });
});

describe("trace line", () => {
  test("keeps a hash and the first 200 characters, with secrets redacted", () => {
    const secretPrompt = `use lin_api_${"a".repeat(40)} and sk-${"b".repeat(30)} ${"word ".repeat(60)}`;
    const parsed = JSON.parse(
      line(secretPrompt, {
        threadId: "t",
        task: null,
        claims: { epics: [], teams: [] },
        team: "ACC",
        candidates: [],
        probabilities: {},
        choice: null,
        action: "stay",
        mode: "shadow",
        latencyMs: 812,
      }, new Date("2026-11-26T06:00:00Z")),
    );
    expect(parsed.promptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(parsed.promptStart).toStartWith("use [redacted] and [redacted] word word");
    expect(parsed.promptStart).not.toContain("lin_api_");
    expect(parsed).toMatchObject({ time: "2026-11-26T06:00:00.000Z", latencyMs: 812, action: "stay" });
  });

  test("leaves ordinary paths and words alone", () => {
    expect(redact("see /Users/someone/Documents/Github/t3-linear-bridge/src/fit/check.ts")).toBe(
      "see /Users/someone/Documents/Github/t3-linear-bridge/src/fit/check.ts",
    );
  });
});
