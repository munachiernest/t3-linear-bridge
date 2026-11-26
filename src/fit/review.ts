// Reviews the prompts sent to recently active T3 threads, all at once.
import { fit, projects } from "../config";
import { assess, type Context, type Conversation, type Suspect } from "./assess";
import type { Decide } from "./decide";
import type { FitLinear } from "./linear";
import { isPrompt, type T3Reader, type Thread } from "./threads";
import { hash, line, type Trace } from "./trace";

export type Deps = { t3: T3Reader; linear: FitLinear; decide: Decide; seen: Set<string> };

export type Report = {
  threads: number;
  prompts: number;
  alreadyReviewed: number;
  reviewed: number;
  suspects: Suspect[];
  errors: { thread: string; error: string }[];
  /** Trace lines to append, one per reviewed prompt. */
  lines: string[];
};

type Settings = typeof fit;

/** Runs `work` over `items`, at most `limit` at a time, keeping their order. */
const pool = async <T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) => {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/** Lets at most `limit` calls of `fn` run at once. */
const limited = <A extends unknown[], R>(limit: number, fn: (...args: A) => Promise<R>) => {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (...args: A): Promise<R> => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      return await fn(...args);
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const review = async (since: Date, deps: Deps, settings: Settings = fit): Promise<Report> => {
  const search = limited(settings.searchConcurrency, deps.linear.search);
  const report: Report = { threads: 0, prompts: 0, alreadyReviewed: 0, reviewed: 0, suspects: [], errors: [], lines: [] };
  const [claims, perProject] = await Promise.all([
    deps.linear.claims(),
    Promise.all(Object.entries(projects).map(async ([team, { root }]) => ({ team, threads: await deps.t3.threads(root) }))),
  ]);
  const active = perProject.flatMap(({ team, threads }) =>
    threads.filter((t) => Date.parse(t.updatedAt) >= since.getTime()).map((thread) => ({ team, thread })),
  );
  report.threads = active.length;

  // Each thread's context and new prompts.
  type Job = { ctx: Context; prompt: string; conversation: Conversation };
  const perThread = await pool(active, settings.concurrency, async ({ team, thread }: { team: string; thread: Thread }) => {
    try {
      const [messages, task] = await Promise.all([
        deps.t3.messages(thread.id, settings.messagesPerThread),
        deps.linear.task(thread.link),
      ]);
      const opening = messages.find((m) => m.role === "user")?.text.trim() ?? null;
      const prompts = messages.flatMap((m, i) => {
        if (!isPrompt(m, settings.minWords)) return [];
        const previous = messages.slice(0, i).findLast((p) => p.role === "assistant");
        const conversation = { opening: opening === m.text.trim() ? null : opening, previousReply: previous?.text.trim() ?? null };
        return [{ prompt: m.text.trim(), conversation }];
      });
      report.prompts += prompts.length;
      const fresh = prompts.filter((p) => !deps.seen.has(`${thread.id} ${hash(p.prompt)}`));
      report.alreadyReviewed += prompts.length - fresh.length;
      const ctx: Context = {
        thread,
        task,
        team: task?.team ?? team,
        epicFor: claims.epics.filter((c) => c.link === thread.link).map((c) => c.project),
        teamFor: claims.teams.filter((c) => c.link === thread.link).map((c) => c.team),
        epics: claims.epics,
      };
      return fresh.map((p): Job => ({ ctx, ...p }));
    } catch (error) {
      report.errors.push({ thread: thread.id, error: message(error) });
      return [];
    }
  });

  await pool(perThread.flat(), settings.concurrency, async ({ ctx, prompt, conversation }) => {
    const started = performance.now();
    const base = {
      threadId: ctx.thread.id,
      task: ctx.task && { id: ctx.task.id, title: ctx.task.title },
      claims: { epics: ctx.epicFor, teams: ctx.teamFor },
      team: ctx.team,
    };
    let trace: Trace;
    try {
      const a = await assess(prompt, ctx, conversation, { linear: { search }, decide: deps.decide }, settings);
      if (a.suspect) report.suspects.push(a.suspect);
      trace = {
        ...base,
        candidates: a.candidates,
        probabilities: a.probabilities,
        choice: a.choice,
        action: a.suspect ? "flag" : "ok",
        ...(a.suspect ? { suggestion: a.suspect.suggestion } : {}),
        latencyMs: Math.round(performance.now() - started),
      };
      report.reviewed++;
    } catch (error) {
      report.errors.push({ thread: ctx.thread.id, error: message(error) });
      trace = { ...base, candidates: [], probabilities: {}, choice: null, action: "error", reason: message(error), latencyMs: Math.round(performance.now() - started) };
    }
    report.lines.push(line(prompt, trace));
  });
  return report;
};
