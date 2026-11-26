// Text that crosses the bridge: Linear → T3 thread, and the thread's reply → Linear.
import { replyLimit } from "./config";
import type { Issue } from "./event";

/** What the receiving thread needs to know besides the comment. */
export type Context = {
  /**
   * True for the first message a thread gets about this issue: only that one carries the issue's
   * URL, description, any handoff note, and the instructions. Later ones are just the comment.
   */
  first: boolean;
  /** Set when the issue has no thread of its own and goes to its epic or team thread instead. */
  via?: { kind: "epic" | "team"; name: string };
};

/** How the owner wants @T3 to behave; sent in the first message about an issue. */
export const workInstruction =
  "If a decision has already been made, do it without asking. " +
  "Reply in one line unless you need a decision from Munachi or have a result worth seeing (a PR, a finding, a blocker). " +
  "If there's nothing new to say, reply with only: On it.";

export const replyLine = "Your reply is posted to the Linear issue, so keep it to a few short paragraphs.";

/** Keeps a thread out of other threads' checkouts; sent in the first message about an issue. */
export const workspaceLine =
  "Work only in this thread's own checkout. Never edit or commit in another thread's worktree; to build on another branch, branch from it here.";

type Incoming = Context & {
  /** Who wrote the comment, or delegated the issue. */
  who: string;
  issue: Issue;
  /** The comment, or undefined when the issue was delegated without one. */
  comment?: string;
};

const handoff = ({ kind, name }: NonNullable<Context["via"]>, identifier: string) =>
  [
    `This issue has no thread of its own, so it came to you as the ${kind === "epic" ? `epic thread for the Linear project "${name}"` : `${name} team thread`}.`,
    `Do the work here, or hand it off: in the thread that should own it (one you start or pick), run \`t3-linear-label ${identifier}\`. After that, @T3 mentions on this issue go to that thread.`,
  ].join(" ");

export const toThread = ({ who, issue, comment, first, via }: Incoming) => {
  const header =
    comment === undefined
      ? `${who} delegated Linear issue ${issue.identifier} to you: ${issue.title}`
      : `${who} commented on Linear issue ${issue.identifier}: ${issue.title}`;
  const said = comment === undefined ? [] : [`Comment:\n${comment.trim()}`];
  if (!first) return [header, ...said].join("\n\n");
  return [
    header,
    issue.url,
    ...(via ? [handoff(via, issue.identifier)] : []),
    ...(issue.description?.trim() ? [`Issue description:\n${issue.description.trim()}`] : []),
    ...said,
    workInstruction,
    workspaceLine,
    replyLine,
  ].join("\n\n");
};

/** Long replies keep their opening paragraphs and point to the thread for the rest. */
export const toLinear = (reply: string, link: string) => {
  const text = reply.trim();
  if (text.length <= replyLimit) return text;
  let summary = "";
  for (const paragraph of text.split(/\n{2,}/)) {
    const next = summary ? `${summary}\n\n${paragraph}` : paragraph;
    if (next.length > replyLimit) break;
    summary = next;
  }
  if (!summary) summary = `${text.slice(0, replyLimit).trimEnd()}…`;
  return `${summary}\n\n[Full reply in T3 Code](${link})`;
};

/** Asks an issue's thread to settle itself once the issue is closed in Linear. */
export const toSettle = (issue: { identifier: string; title: string; state: { name: string } }) =>
  [
    `Linear issue ${issue.identifier} (${issue.title}) moved to ${issue.state.name}.`,
    'Settle this thread: call the T3 tool t3_thread_organize with action "settle" and no threadId. Do nothing else, and keep your reply to one line.',
  ].join("\n\n");

/** Asks a thread to wind down when someone presses Stop on the issue's session in Linear. */
export const toStop = (identifier: string) =>
  `Linear asked you to stop this work (issue ${identifier}). Finish your current step, stop, and post a short status.`;
