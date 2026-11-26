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
import type { Reply, T3 } from "./t3";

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
export const epicThread = (r: Routing) => (r.project ? threadFrom(r.project.links) : undefined);

/** The team's thread, if one claimed it. */
export const teamThread = (r: Routing) => {
  if (!r.team.thread) return undefined;
  const thread = threadFrom([r.team.thread.trim()]);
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
  return thread;
};

/** The existing thread an issue routes to, and the context it needs. */
export const owner = (r: Routing): { thread: Thread; context: Context } | undefined => {
  const label = labelThread(r);
  const own = issueThread(r);
  if (label) return { thread: label, context: { fresh: label.id !== own?.id } };
  if (own) return { thread: own, context: { fresh: false } };
  const epic = epicThread(r);
  if (epic) return { thread: epic, context: { fresh: true, via: { kind: "epic", name: r.project!.name } } };
  const team = teamThread(r);
  if (team) return { thread: team, context: { fresh: true, via: { kind: "team", name: r.team.key } } };
  return undefined;
};

type Delivery = {
  issue: Issue;
  compose: (context: Context) => string;
  onThread: (thread: Thread) => Promise<void>;
};

export const router = (deps: { linear: Linear; t3: T3 }) => {
  // Per issue, each message waits until the one before it knows its thread, so one issue gets one thread.
  const queues = new Map<string, Promise<void>>();

  return async ({ issue, compose, onThread }: Delivery): Promise<{ thread: Thread; reply: Reply }> => {
    const before = queues.get(issue.id) ?? Promise.resolve();
    const known = Promise.withResolvers<void>();
    const mine = before.then(() => known.promise);
    queues.set(issue.id, mine);
    try {
      await before;
      const found = owner(await deps.linear.routing(issue.id));
      if (found) {
        known.resolve();
        await onThread(found.thread);
        return { thread: found.thread, reply: await deps.t3.send(found.thread.id, compose(found.context)) };
      }

      const project = projects[issue.team.key];
      if (!project) throw new Refusal(`No T3 project is set for Linear team ${issue.team.key}.`);

      let thread: Thread | undefined;
      const reply = await deps.t3.start(
        project,
        `${issue.identifier} ${issue.title}`,
        compose({ fresh: true }),
        async (id) => {
          thread = { id, link: (await deps.t3.show(id)).link };
          await deps.linear.attach(issue.id, thread);
          known.resolve();
          await onThread(thread);
        },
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
