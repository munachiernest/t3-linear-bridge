// Picks the T3 thread for an issue and delivers a message to it.
// A "T3 › <name>" label, whose description is a thread link, wins; otherwise the issue's "T3 Code thread" attachment;
// otherwise a new thread. The attachment always records where the issue routes.
import { projects } from "./config";
import type { Issue } from "./event";
import type { Linear } from "./linear";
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

type Delivery = {
  issue: Issue;
  /** The message; `fresh` is true when the thread hasn't had this issue before and so needs its context. */
  compose: (fresh: boolean) => string;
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
      const { labels, attachments } = await deps.linear.routing(issue.id);
      const attached = threadFrom(attachments.map((a) => a.url));

      if (labels.length > 1) {
        throw new Refusal(
          `This issue has ${labels.length} T3 labels (${labels.map((l) => `"T3 › ${l.name}"`).join(", ")}), so it wasn't sent. Keep one.`,
        );
      }
      if (labels.length === 1) {
        const label = labels[0]!;
        const thread = threadFrom([label.description?.trim() ?? ""]);
        if (!thread) {
          throw new Refusal(
            `The label "T3 › ${label.name}" has no T3 thread link in its description, so it wasn't sent. Set the description to the thread's link (https://app.t3.codes/threads/…).`,
          );
        }
        const moved = attached?.id !== thread.id;
        if (moved) {
          for (const a of attachments) if (threadFrom([a.url])) await deps.linear.detach(a.id);
          await deps.linear.attach(issue.id, thread);
        }
        known.resolve();
        await onThread(thread);
        return { thread, reply: await deps.t3.send(thread.id, compose(moved)) };
      }

      if (attached) {
        known.resolve();
        await onThread(attached);
        return { thread: attached, reply: await deps.t3.send(attached.id, compose(false)) };
      }

      const project = projects[issue.team.key];
      if (!project) throw new Refusal(`No T3 project is set for Linear team ${issue.team.key}.`);

      let thread: Thread | undefined;
      const reply = await deps.t3.start(
        project,
        `${issue.identifier} ${issue.title}`,
        compose(true),
        async (id) => {
          thread = { id, link: await deps.t3.link(id) };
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
