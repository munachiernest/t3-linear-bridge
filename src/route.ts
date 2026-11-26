// Picks the T3 thread for an issue and delivers a message to it, most specific first:
// 1. a "T3 › <name>" label, whose description is a thread link (an explicit override);
// 2. the issue's own thread: its "T3 Code thread" attachment;
// 3. the epic thread: a "T3 epic thread" link on the issue's project;
// 4. the team thread: the description of the team's "T3 team thread" label;
// 5. a new issue thread titled "<identifier> <issue title>", which attaches itself.
// Threads claim issues, projects and teams with `t3-linear-label` (src/claim).
import { projects } from "./config";
import type { Issue } from "./event";
import type { Linear, Routing } from "./linear";
import type { Context } from "./message";
import { Refusal } from "./refusal";
import type { Sent } from "./sent";
import type { OnReply, Reply, T3 } from "./t3";

export type Thread = { id: string; link: string };

// Thread ids may carry a prefix, as in "mcp:<uuid>", which the link percent-encodes.
const threadLink = /^https:\/\/app\.t3\.codes\/threads\/[^/]+\/([^/?#]+)$/;

export const threadFrom = (urls: string[]): Thread | undefined => {
  for (const url of urls) {
    const id = threadLink.exec(url)?.[1];
    if (id) return { id: decodeURIComponent(id), link: url };
  }
};

/** The issue's own thread, from its attachment. */
export const issueThread = (r: Routing) => threadFrom(r.attachments.map((a) => a.url));

/** The thread of the issue's project (epic), if one claimed it. */
export const epicThread = (r: Routing) => (r.project ? threadFrom(r.project.links.map((l) => l.url)) : undefined);

/** The team's thread, if one claimed it. */
export const teamThread = (r: Routing) => {
  const description = r.team.label?.description?.trim();
  if (!description) return undefined;
  const thread = threadFrom([description]);
  if (!thread) {
    throw new Refusal(`The ${r.team.key} team's "T3 team thread" label has no T3 thread link in its description.`);
  }
  return thread;
};

const labelThread = ({ labels }: Routing) => {
  if (labels.length > 1) {
    throw new Refusal(
      `This issue has ${labels.length} T3 labels (${labels.map((l) => `"T3 › ${l.name}"`).join(", ")}), so it wasn't sent. Keep one.`,
    );
  }
  const label = labels[0];
  if (!label) return undefined;
  const thread = threadFrom([label.description?.trim() ?? ""]);
  if (!thread) {
    throw new Refusal(
      `The label "T3 › ${label.name}" has no T3 thread link in its description, so it wasn't sent. Set the description to the thread's link (https://app.t3.codes/threads/…).`,
    );
  }
  return { label, thread };
};

/** One existing thread the issue could route to, with what to say and do if that thread is gone. */
type Claim = {
  thread: Thread;
  /** Set for an epic or team thread, which gets the issue for lack of its own thread. */
  via?: Context["via"];
  /** Removes the claim from Linear. */
  drop: () => Promise<void>;
  /** The thought posted after dropping it; `state` is "deleted" or "archived". */
  dropped: (state: string) => string;
};

/** The issue's claims, most specific first: label, issue thread, epic thread, team thread. */
export const claims = (issueId: string, r: Routing, linear: Linear): Claim[] => {
  const list: Claim[] = [];
  const label = labelThread(r);
  const own = issueThread(r);
  if (label) {
    list.push({
      thread: label.thread,
      drop: () => linear.removeLabel(issueId, label.label.id),
      dropped: (state) => `The label "T3 › ${label.label.name}" pointed at a ${state} T3 thread, so it was taken off this issue.`,
    });
  }
  if (own) {
    list.push({
      thread: own,
      drop: async () => {
        for (const a of r.attachments) if (a.url === own.link) await linear.detach(a.id);
      },
      dropped: (state) => `This issue's T3 thread was ${state}, so its link was removed.`,
    });
  }
  const epic = epicThread(r);
  if (epic && r.project) {
    const { name, links } = r.project;
    list.push({
      thread: epic,
      via: { kind: "epic", name },
      drop: async () => {
        for (const l of links) if (l.url === epic.link) await linear.removeLink(l.id);
      },
      dropped: (state) => `The epic thread for the project "${name}" was ${state}, so its link was removed from the project.`,
    });
  }
  const team = teamThread(r);
  if (team && r.team.label) {
    const { key, label: teamLabel } = r.team;
    list.push({
      thread: team,
      via: { kind: "team", name: key },
      drop: () => linear.deleteLabel(teamLabel.id),
      dropped: (state) => `The ${key} team thread was ${state}, so its "T3 team thread" label was removed.`,
    });
  }
  return list;
};

/**
 * The first claim whose thread can still take messages. A deleted or archived thread's claim is
 * dropped, with a note, and the next level is tried. Any other failure is thrown, not guessed at.
 */
export const live = async (
  issueId: string,
  r: Routing,
  deps: { linear: Linear; t3: Pick<T3, "status"> },
  note: (text: string) => Promise<void>,
) => {
  for (const claim of claims(issueId, r, deps.linear)) {
    const state = await deps.t3.status(claim.thread.id);
    if (state === "open") return claim;
    await claim.drop();
    await note(claim.dropped(state));
  }
  return undefined;
};

type Delivery = {
  issue: Issue;
  compose: (context: Context) => string;
  onThread: (thread: Thread) => Promise<void>;
  /** Tells the person something about the routing, e.g. a dead claim that was dropped. */
  note: (text: string) => Promise<void>;
  /** Gets the thread's first reply while the run may still be going. */
  onReply: OnReply;
};

export const router = (deps: { linear: Linear; t3: T3; sent: Sent }) => {
  // Per issue, each message waits until the one before it knows its thread, so one issue gets one thread.
  const queues = new Map<string, Promise<void>>();

  return async ({ issue, compose, onThread, note, onReply }: Delivery): Promise<{ thread: Thread; reply: Reply }> => {
    const before = queues.get(issue.id) ?? Promise.resolve();
    const known = Promise.withResolvers<void>();
    const mine = before.then(() => known.promise);
    queues.set(issue.id, mine);
    try {
      await before;
      const found = await live(issue.id, await deps.linear.routing(issue.id), deps, note);
      if (found) {
        known.resolve();
        await onThread(found.thread);
        const { thread } = found;
        // Marked before sending, so a mention during a long run doesn't repeat the context.
        const first = !(await deps.sent.has(thread.id, issue.id));
        if (first) await deps.sent.add(thread.id, issue.id);
        try {
          return { thread, reply: await deps.t3.send(thread.id, compose({ first, via: found.via }), onReply) };
        } catch (error) {
          if (first) await deps.sent.remove(thread.id, issue.id);
          throw error;
        }
      }

      const project = projects[issue.team.key];
      if (!project) throw new Refusal(`No T3 project is set for Linear team ${issue.team.key}.`);

      let thread: Thread | undefined;
      const reply = await deps.t3.start(
        project,
        `${issue.identifier} ${issue.title}`,
        compose({ first: true }),
        async (id) => {
          thread = { id, link: (await deps.t3.show(id)).link };
          await deps.sent.add(id, issue.id);
          await deps.linear.attach(issue.id, thread);
          known.resolve();
          await onThread(thread);
        },
        onReply,
      );
      if (!thread) throw new Error(`T3 didn't start a thread: ${reply.text}`);
      return { thread, reply };
    } finally {
      known.resolve();
      if (queues.get(issue.id) === mine) queues.delete(issue.id);
    }
  };
};

export type Router = ReturnType<typeof router>;
