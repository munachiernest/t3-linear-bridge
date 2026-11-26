import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fit } from "../src/config";
import { assess, type Context } from "../src/fit/assess";
import type { Decide } from "../src/fit/decide";
import { type FitLinear, patiently, type Task } from "../src/fit/linear";
import { review } from "../src/fit/review";
import { isPrompt, type Message, type T3Reader, type Thread } from "../src/fit/threads";
import { append, hash, line, redact, seen } from "../src/fit/trace";

const link = (id: string) => `https://app.t3.codes/threads/env/${id}`;
const task = (id: string, title: string, thread: string | null = null): Task => ({
  id,
  title,
  team: "ACC",
  project: "Scanner",
  description: `${title}, in more words.`,
  thread,
});
const own = task("ACC-12", "Fix focus ring", link("here"));
const other = task("ACC-27", "Cut false positives in the AI scan", link("fp"));
const unthreaded = task("ACC-30", "AI scan decisions");
const elsewhere = { ...task("NON-3", "Grant draft"), team: "NON" };
const thread: Thread = { id: "here", title: "Focus ring work", link: link("here"), updatedAt: "2026-11-26T05:00:00Z" };
const ctx: Context = { thread, task: own, team: "ACC", epicFor: [], teamFor: [], epics: [{ project: "Liquid", link: link("liquid") }] };
const prompt = "please make the AI scan report fewer false positives on buttons";

const linear = (matches: Task[] = [own, other, unthreaded, elsewhere]): FitLinear => ({
  claims: async () => ({ teams: [], epics: [{ project: "Liquid", link: link("liquid") }] }),
  search: async () => matches,
  task: async (url) => (url === link("here") ? own : null),
});
const none = { opening: null, previousReply: null };
const answer = (probabilities: Record<string, number>): Decide => async () => probabilities;

describe("assess one prompt", () => {
  test("offers same-team candidates, other epics, here and none, and flags nothing when here wins", async () => {
    let offered: string[] = [];
    const decide: Decide = async (_s, options) => {
      offered = Object.keys(options);
      return { here: 0.9, "ACC-27": 0.05, none: 0.05 };
    };
    const a = await assess(prompt, ctx, none, { linear: linear(), decide });
    expect(offered).toEqual(["here", "ACC-27", "ACC-30", "epic:Liquid", "none"]);
    expect(a.suspect).toBeNull();
    expect(a.choice).toBe("here");
  });

  test("a better-fitting issue at p >= 0.75: move to its thread", async () => {
    const a = await assess(prompt, ctx, none, { linear: linear(), decide: answer({ here: 0.1, "ACC-27": 0.85, none: 0.05 }) });
    expect(a.suspect).toEqual({
      thread: { id: "here", title: "Focus ring work", link: link("here") },
      task: { id: "ACC-12", title: "Fix focus ring" },
      prompt,
      betterFit: { kind: "issue", id: "ACC-27", title: "Cut false positives in the AI scan", thread: link("fp"), p: 0.85 },
      pHere: 0.1,
      suggestion: "move to ACC-27's thread",
    });
  });

  test("a better-fitting issue with no thread, and a better-fitting epic", async () => {
    const issue = await assess(prompt, ctx, none, { linear: linear(), decide: answer({ here: 0.1, "ACC-30": 0.8, none: 0.1 }) });
    expect(issue.suspect?.suggestion).toBe("move to ACC-30 (no thread yet; claim it with t3-linear-label ACC-30)");
    const epic = await assess(prompt, ctx, none, { linear: linear(), decide: answer({ here: 0.1, "epic:Liquid": 0.8, none: 0.1 }) });
    expect(epic.suspect?.betterFit).toMatchObject({ kind: "epic", id: "Liquid", thread: link("liquid"), p: 0.8 });
    expect(epic.suspect?.suggestion).toBe("move to the Liquid epic thread");
  });

  test("below 0.75 it flags only when the prompt clearly isn't about this thread's task", async () => {
    const unsure = await assess(prompt, ctx, none, { linear: linear(), decide: answer({ here: 0.3, "ACC-27": 0.7 }) });
    expect(unsure.suspect).toBeNull();
    const newWork = await assess(prompt, ctx, none, { linear: linear(), decide: answer({ here: 0.1, "ACC-27": 0.3, none: 0.6 }) });
    expect(newWork.suspect).toMatchObject({ betterFit: null, pHere: 0.1, suggestion: "new task?" });
    const misplaced = await assess(prompt, ctx, none, { linear: linear(), decide: answer({ here: 0.2, "ACC-27": 0.6, none: 0.2 }) });
    expect(misplaced.suspect).toMatchObject({ betterFit: null, suggestion: "looks misplaced, take a second look" });
  });
});

describe("which messages are prompts", () => {
  const msg = (text: string, role = "user"): Message => ({ role, runId: "r", text });
  test("keeps the owner's prompts only", () => {
    expect(isPrompt(msg(prompt), 6)).toBe(true);
    expect(isPrompt(msg("fix the focus ring"), 6)).toBe(false);
    expect(isPrompt(msg("/code-review high please look at all of it"), 6)).toBe(false);
    expect(isPrompt(msg(prompt, "assistant"), 6)).toBe(false);
    expect(isPrompt(msg(prompt, "system"), 6)).toBe(false);
    for (const bridge of [
      "Ada Lovelace commented on Linear issue ACC-12: Fix focus ring\n\nhttps://linear.app/x",
      "Ada Lovelace delegated Linear issue ACC-12 to you: Fix focus ring",
      "Linear asked you to stop this work (issue ACC-12). Finish your current step, stop, and post a short status.",
      "Linear issue ACC-12 (Fix focus ring) moved to Done.\n\nSettle this thread: call the T3 tool",
    ]) expect(isPrompt(msg(bridge), 6)).toBe(false);
  });
});

describe("review", () => {
  const since = new Date("2026-11-25T06:00:00Z");
  const threads: Thread[] = [
    thread,
    { id: "old", title: "Old work", link: link("old"), updatedAt: "2026-11-24T00:00:00Z" },
    { id: "loose", title: "Loose ends", link: link("loose"), updatedAt: "2026-11-26T01:00:00Z" },
  ];
  const messages: Record<string, Message[]> = {
    here: [
      { role: "user", runId: "1", text: prompt },
      { role: "assistant", runId: "1", text: "Done." },
      { role: "user", runId: "2", text: "and also tighten the focus ring contrast on dark mode please" },
    ],
    loose: [{ role: "user", runId: "1", text: "write the grant draft for the accessibility fund next week" }],
  };
  const t3 = (calls: string[]): T3Reader => ({
    threads: async (project) => {
      calls.push(`threads ${project.split("/").pop()}`);
      return threads;
    },
    messages: async (id, count) => {
      calls.push(`messages ${id} ${count}`);
      return messages[id] ?? [];
    },
  });

  test("checks only threads active since the time, concurrently, and reports the suspects", async () => {
    const calls: string[] = [];
    let inFlight = 0;
    let most = 0;
    const decide: Decide = async (state): Promise<Record<string, number>> => {
      inFlight++;
      most = Math.max(most, inFlight);
      await Bun.sleep(20);
      inFlight--;
      const text = String(state.prompt);
      if (text.includes("false positives")) return { here: 0.05, "ACC-27": 0.9, none: 0.05 };
      if (text.includes("grant")) return { here: 0.05, none: 0.95 };
      return { here: 0.95, none: 0.05 };
    };
    const report = await review(since, { t3: t3(calls), linear: linear(), decide, seen: new Set() });
    expect(calls).toContain(`messages here ${fit.messagesPerThread}`);
    expect(calls.some((c) => c.startsWith("messages old"))).toBe(false);
    expect(report).toMatchObject({ threads: 2, prompts: 3, alreadyReviewed: 0, reviewed: 3, errors: [] });
    expect(report.suspects.map((s) => [s.thread.id, s.suggestion])).toEqual(
      expect.arrayContaining([
        ["here", "move to ACC-27's thread"],
        ["loose", "new task?"],
      ]),
    );
    expect(report.suspects).toHaveLength(2);
    expect(report.lines).toHaveLength(3);
    expect(most).toBeGreaterThan(1);
  });

  test("runs at most two semantic searches at once", async () => {
    let inFlight = 0;
    let most = 0;
    const slowSearch: FitLinear = {
      ...linear(),
      search: async () => {
        inFlight++;
        most = Math.max(most, inFlight);
        await Bun.sleep(20);
        inFlight--;
        return [own, other];
      },
    };
    await review(since, { t3: t3([]), linear: slowSearch, decide: answer({ here: 0.9 }), seen: new Set() });
    expect(most).toBe(fit.searchConcurrency);
  });

  test("gives each prompt the thread's opening prompt and the reply it answers", async () => {
    const states: Record<string, unknown>[] = [];
    const decide: Decide = async (state) => {
      states.push(state);
      return { here: 0.9 };
    };
    await review(since, { t3: t3([]), linear: linear(), decide, seen: new Set() });
    const followUp = states.find((s) => String(s.prompt).includes("contrast"))!;
    expect(followUp.thisThread).toMatchObject({ openingPrompt: prompt, replyBeforeThisPrompt: "Done." });
    const first = states.find((s) => String(s.prompt).includes("false positives"))!;
    expect(first.thisThread).toMatchObject({ openingPrompt: null, replyBeforeThisPrompt: null });
  });

  test("skips prompts it has already reviewed, so repeated runs only see new ones", async () => {
    const already = new Set([`here ${hash(prompt)}`]);
    const report = await review(since, { t3: t3([]), linear: linear(), decide: answer({ here: 0.9 }), seen: already });
    expect(report).toMatchObject({ prompts: 3, alreadyReviewed: 1, reviewed: 2 });
  });

  test("an error on one thread or prompt is reported and the rest still run", async () => {
    const failing: T3Reader = { ...t3([]), messages: async (id) => { if (id === "loose") throw new Error("t3 thread show: gone"); return messages[id] ?? []; } };
    const decide: Decide = async (state) => {
      if (String(state.prompt).includes("contrast")) throw new Error("Decision 429: slow down");
      return { here: 0.9 };
    };
    const report = await review(since, { t3: failing, linear: linear(), decide, seen: new Set() });
    expect(report.errors).toEqual(
      expect.arrayContaining([
        { thread: "loose", error: "t3 thread show: gone" },
        { thread: "here", error: "Decision 429: slow down" },
      ]),
    );
    expect(report.reviewed).toBe(1);
    expect(report.lines.map((l) => JSON.parse(l).action).sort()).toEqual(["error", "ok"]);
  });
});

describe("trace", () => {
  test("a line keeps a hash and the first 200 characters, with secrets redacted", () => {
    const secretPrompt = `use lin_api_${"a".repeat(40)} and sk-${"b".repeat(30)} ${"word ".repeat(60)}`;
    const parsed = JSON.parse(
      line(
        secretPrompt,
        { threadId: "t", task: null, claims: { epics: [], teams: [] }, team: "ACC", candidates: [], probabilities: {}, choice: null, action: "ok", latencyMs: 812 },
        new Date("2026-11-26T06:00:00Z"),
      ),
    );
    expect(parsed).toMatchObject({ time: "2026-11-26T06:00:00.000Z", source: "review", latencyMs: 812, promptHash: hash(secretPrompt) });
    expect(parsed.promptStart).toStartWith("use [redacted] and [redacted] word word");
    expect(redact("see /Users/someone/Documents/Github/t3-linear-bridge/src/fit/assess.ts")).toBe(
      "see /Users/someone/Documents/Github/t3-linear-bridge/src/fit/assess.ts",
    );
  });

  test("appended lines are read back as already reviewed", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "fit-")), "decisions.jsonl");
    expect((await seen(file)).size).toBe(0);
    const trace = { threadId: "t", task: null, claims: { epics: [], teams: [] }, team: "ACC", candidates: [], probabilities: {}, choice: null, action: "ok" as const, latencyMs: 1 };
    await append([line(prompt, trace), line("another prompt that failed to be checked", { ...trace, action: "error" })], file);
    expect(await seen(file)).toEqual(new Set([`t ${hash(prompt)}`]));
  });
});

describe("Linear rate limits", () => {
  test("a 429 is retried with backoff; other errors are not", async () => {
    let calls = 0;
    const flaky = async () => {
      if (++calls < 3) throw new Error("Linear 429: ratelimit exceeded");
      return "ok";
    };
    expect(await patiently(flaky, [1, 1, 1])).toBe("ok");
    expect(calls).toBe(3);
    let other = 0;
    await expect(patiently(async () => { other++; throw new Error("Linear 400: bad query"); }, [1, 1])).rejects.toThrow("Linear 400");
    expect(other).toBe(1);
  });
});
