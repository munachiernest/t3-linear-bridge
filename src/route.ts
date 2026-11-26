// Picks the T3 thread for an issue and delivers a message to it.
// The issue's "T3 Code thread" attachment is the only record of that link.
import { projects } from "./config";
import type { Issue } from "./event";
import type { Linear } from "./linear";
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
  /** The message; `fresh` is true when it opens a new thread and so needs the issue's context. */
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
      const attached = threadFrom(await deps.linear.attachmentUrls(issue.id));
      if (attached) {
        known.resolve();
        await onThread(attached);
        return { thread: attached, reply: await deps.t3.send(attached.id, compose(false)) };
      }

      const project = projects[issue.team.key];
      if (!project) throw new Error(`No T3 project is set for Linear team ${issue.team.key}.`);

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
