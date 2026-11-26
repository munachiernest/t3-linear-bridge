// Checks one prompt sent to a T3 thread against the team's other open tasks.
// Never blocks: past the time budget, or on any error, it returns no context.
import { fit } from "../config";
import type { Decide } from "./decide";
import type { FitLinear, Task } from "./linear";

export type Input = { prompt: string; threadId?: string; cwd: string };

export type Deps = {
  linear: FitLinear;
  decide: Decide;
  /** The thread's link, from `t3 thread show`. */
  link: (threadId: string, signal: AbortSignal) => Promise<string>;
  /** The Linear team whose T3 project holds this working directory, if any. */
  teamOf: (cwd: string) => Promise<string | null>;
};

export type Action = "skipped" | "no-team" | "no-candidates" | "stay" | "would-route" | "routed" | "error";

export type Trace = {
  threadId: string;
  task: { id: string; title: string } | null;
  claims: { epics: string[]; teams: string[] };
  team: string | null;
  candidates: { id: string; title: string }[];
  probabilities: Record<string, number>;
  choice: string | null;
  action: Action;
  mode: typeof fit.mode;
  latencyMs: number;
  reason?: string;
};

export type Result = { context?: string; trace?: Trace };

type Settings = Pick<typeof fit, "mode" | "threshold" | "budgetMs" | "minWords" | "candidates">;

const routeContext = (task: Task, p: number) =>
  task.thread
    ? `This prompt fits ${task.id} ${task.title} better (p=${p.toFixed(2)}); its thread is ${task.thread}. Queue the work there with t3_thread_send and reply in one line: 'Being worked on here: ${task.thread}'.`
    : `This prompt fits ${task.id} ${task.title} better (p=${p.toFixed(2)}), and that issue has no thread yet. Do it here and claim it with \`t3-linear-label ${task.id}\`.`;

export const check = async (input: Input, deps: Deps, settings: Settings = fit): Promise<Result> => {
  const threadId = input.threadId?.trim();
  if (!threadId) return {};
  const started = performance.now();
  const trace: Trace = {
    threadId,
    task: null,
    claims: { epics: [], teams: [] },
    team: null,
    candidates: [],
    probabilities: {},
    choice: null,
    action: "skipped",
    mode: settings.mode,
    latencyMs: 0,
  };
  const done = (action: Action, extra: Partial<Trace> = {}, context?: string): Result => {
    // A copy, so a run that outlives the budget can't change what was already returned.
    const final = { ...trace, ...extra, action, latencyMs: Math.round(performance.now() - started) };
    return context ? { context, trace: final } : { trace: final };
  };

  const prompt = input.prompt.trim();
  if (prompt.startsWith("/")) return done("skipped", { reason: "slash command" });
  if (prompt.split(/\s+/).filter(Boolean).length < settings.minWords) return done("skipped", { reason: "short prompt" });

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`timed out after ${settings.budgetMs}ms`));
    }, settings.budgetMs);
  });

  const run = async (signal: AbortSignal): Promise<Result> => {
    const [{ link, task }, overview, cwdTeam] = await Promise.all([
      deps.link(threadId, signal).then(async (link) => ({ link, task: await deps.linear.task(link, signal) })),
      deps.linear.overview(prompt, signal),
      deps.teamOf(input.cwd),
    ]);
    const epics = overview.epicClaims.filter((c) => c.link === link).map((c) => c.project);
    const teams = overview.teamClaims.filter((c) => c.link === link).map((c) => c.team);
    Object.assign(trace, { task: task && { id: task.id, title: task.title }, claims: { epics, teams } });

    const team = task?.team ?? teams[0] ?? cwdTeam;
    trace.team = team;
    if (!team) return done("no-team");

    const candidates = overview.matches
      .filter((m) => m.team === team && m.id !== task?.id)
      .slice(0, settings.candidates);
    trace.candidates = candidates.map((c) => ({ id: c.id, title: c.title }));
    if (!candidates.length) return done("no-candidates");

    const options: Record<string, string> = {
      here: task
        ? `This thread's own task: ${task.id} ${task.title}`
        : `This thread's current work${epics.length ? ` (epic thread for ${epics.join(", ")})` : teams.length ? ` (team thread for ${teams.join(", ")})` : ""}`,
      ...Object.fromEntries(candidates.map((c) => [c.id, `${c.title}${c.project ? ` (project: ${c.project})` : ""}`])),
      none: "A new or unrelated piece of work",
    };
    const state = {
      prompt: prompt.slice(0, 4000),
      thisThread: { task, epicFor: epics, teamFor: teams },
      candidates: candidates.map(({ id, title, project, description }) => ({ id, title, project, description })),
    };
    const probabilities = await deps.decide(state, options, signal);
    const choice = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    Object.assign(trace, { probabilities, choice });

    const best = candidates
      .map((c) => ({ task: c, p: probabilities[c.id] ?? 0 }))
      .sort((a, b) => b.p - a.p)[0];
    if (!best || best.p < settings.threshold) return done("stay");
    if (settings.mode === "shadow") return done("would-route", { reason: `${best.task.id} p=${best.p.toFixed(2)}` });
    return done("routed", { reason: `${best.task.id} p=${best.p.toFixed(2)}` }, routeContext(best.task, best.p));
  };

  try {
    return await Promise.race([run(controller.signal), timeout]);
  } catch (error) {
    controller.abort();
    return done("error", { reason: error instanceof Error ? error.message : String(error) });
  } finally {
    clearTimeout(timer);
  }
};
