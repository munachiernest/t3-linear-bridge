// Asks whether one prompt belongs to its thread, another open task or epic, or new work.
import { fit } from "../config";
import type { Decide } from "./decide";
import type { FitLinear, Task } from "./linear";
import type { Thread } from "./threads";
import { redact } from "./trace";

/** What the review knows about the thread a prompt was sent to. */
export type Context = {
  thread: Thread;
  task: Task | null;
  team: string;
  /** Projects and teams this thread is the epic or team thread for. */
  epicFor: string[];
  teamFor: string[];
  /** Other threads' epic claims, offered as candidates. */
  epics: { project: string; link: string }[];
};

/** The conversation around a prompt, so short follow-ups read as part of the thread. */
export type Conversation = { opening: string | null; previousReply: string | null };

export type BetterFit = { kind: "issue" | "epic"; id: string; title: string; thread: string | null; p: number };

export type Suspect = {
  thread: { id: string; title: string; link: string };
  task: { id: string; title: string } | null;
  prompt: string;
  betterFit: BetterFit | null;
  pHere: number;
  suggestion: string;
};

export type Assessment = {
  candidates: { id: string; title: string }[];
  probabilities: Record<string, number>;
  choice: string | null;
  suspect: Suspect | null;
};

type Settings = Pick<typeof fit, "threshold" | "lowHere" | "candidates">;

const epicKey = (project: string) => `epic:${project}`;

const suggest = (best: BetterFit | null, probabilities: Record<string, number>) => {
  if (best?.kind === "epic") return `move to the ${best.id} epic thread`;
  if (best) return best.thread ? `move to ${best.id}'s thread` : `move to ${best.id} (no thread yet; claim it with t3-linear-label ${best.id})`;
  const top = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top === "none" ? "new task?" : "looks misplaced, take a second look";
};

export const assess = async (
  prompt: string,
  ctx: Context,
  conversation: Conversation,
  deps: { linear: Pick<FitLinear, "search">; decide: Decide },
  settings: Settings = fit,
): Promise<Assessment> => {
  const matches = await deps.linear.search(prompt);
  const issues = matches.filter((m) => m.team === ctx.team && m.id !== ctx.task?.id).slice(0, settings.candidates);
  const epics = ctx.epics.filter((e) => e.link !== ctx.thread.link && !ctx.epicFor.includes(e.project));

  const here = ctx.task
    ? `This thread's own task: ${ctx.task.id} ${ctx.task.title}`
    : `This thread's own work (${ctx.thread.title}), continuing its conversation${ctx.epicFor.length ? ` (epic thread for ${ctx.epicFor.join(", ")})` : ""}${ctx.teamFor.length ? ` (team thread for ${ctx.teamFor.join(", ")})` : ""}`;
  const options: Record<string, string> = {
    here,
    ...Object.fromEntries(issues.map((c) => [c.id, `${c.title}${c.project ? ` (project: ${c.project})` : ""}`])),
    ...Object.fromEntries(epics.map((e) => [epicKey(e.project), `The ${e.project} epic as a whole`])),
    none: "A new or unrelated piece of work",
  };
  const state = {
    prompt: prompt.slice(0, 4000),
    thisThread: {
      title: ctx.thread.title,
      task: ctx.task,
      epicFor: ctx.epicFor,
      teamFor: ctx.teamFor,
      openingPrompt: conversation.opening?.slice(0, 600) ?? null,
      replyBeforeThisPrompt: conversation.previousReply?.slice(0, 800) ?? null,
    },
    candidates: issues.map(({ id, title, project, description }) => ({ id, title, project, description })),
    epics: epics.map((e) => e.project),
  };
  const probabilities = await deps.decide(state, options);
  const choice = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const fits: BetterFit[] = [
    ...issues.map((c) => ({ kind: "issue" as const, id: c.id, title: c.title, thread: c.thread, p: probabilities[c.id] ?? 0 })),
    ...epics.map((e) => ({ kind: "epic" as const, id: e.project, title: e.project, thread: e.link, p: probabilities[epicKey(e.project)] ?? 0 })),
  ].sort((a, b) => b.p - a.p);
  const best = fits[0] && fits[0].p >= settings.threshold ? fits[0] : null;
  const pHere = probabilities.here ?? 0;

  const flagged = best !== null || pHere < settings.lowHere;
  return {
    candidates: [...issues.map((c) => ({ id: c.id, title: c.title })), ...epics.map((e) => ({ id: epicKey(e.project), title: e.project }))],
    probabilities,
    choice,
    suspect: flagged
      ? {
          thread: { id: ctx.thread.id, title: ctx.thread.title, link: ctx.thread.link },
          task: ctx.task && { id: ctx.task.id, title: ctx.task.title },
          prompt: redact(prompt.slice(0, 200)),
          betterFit: best,
          pHere,
          suggestion: suggest(best, probabilities),
        }
      : null,
  };
};
