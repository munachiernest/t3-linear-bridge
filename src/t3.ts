// Runs the `t3 thread` CLI against the T3 Code server on this Mac.
import { t3Bin } from "./config";

/** completed: the agent replied. waiting: it needs an answer in T3. failed: the run ended badly. */
export type Reply = { status: "completed" | "waiting" | "failed"; text: string };

export type T3 = {
  /** Starts a thread; `onThread` gets its id as soon as it exists, before the run ends. */
  /** Starts a thread in a new worktree of its own, branched from `project.base`. */
  start(
    project: { root: string; base: string },
    title: string,
    message: string,
    onThread: (id: string) => Promise<void>,
    onReply?: OnReply,
  ): Promise<Reply>;
  /** Sends and waits for the run to end; `onReply` gets the run's first reply as soon as T3 shows it. */
  send(threadId: string, message: string, onReply?: OnReply): Promise<Reply>;
  /** Queues a message without waiting for the run. `t3 thread send` always queues: a busy thread gets it as its next turn and is never interrupted. */
  notify(threadId: string, message: string): Promise<void>;
  show(threadId: string): Promise<{ title: string; link: string; settled: boolean }>;
  /** Whether a thread can take messages. Settled threads can (a message reopens them); archived ones can't. */
  status(threadId: string): Promise<"open" | "archived" | "deleted">;
};

/**
 * T3's thread_not_found failure, which the CLI prints without its code. Every such message for a
 * missing or deleted thread starts "Thread <id> was not found" or "Thread <id> is no longer available".
 */
export const notFound = (stderr: string[], threadId: string) =>
  stderr.some(
    (l) => l.startsWith(`Thread ${threadId} was not found`) || l.startsWith(`Thread ${threadId} is no longer available`),
  );

export type OnReply = (text: string) => Promise<void>;

/**
 * `t3 thread start` for a new issue thread. `--worktree` gives it a new worktree branched from
 * the base ref; without it, T3 would run the thread in the project root.
 */
export const startArgs = (project: { root: string; base: string }, title: string) => [
  "thread", "start", "--wait", "--title", title, "--worktree", project.base, project.root, "-",
];

type Shown = { role: string; runId: string; text: string };

/** The first reply in the run that the `sent` message started, if T3 shows one yet. */
export const firstReply = (messages: Shown[], sent: string) => {
  const i = messages.findLastIndex((m) => m.role === "user" && m.text.trim() === sent.trim());
  if (i < 0) return undefined;
  const runId = messages[i]!.runId;
  return messages
    .slice(i + 1)
    .find((m) => m.role === "assistant" && m.runId === runId && m.text.trim())
    ?.text.trim();
};

const pollEveryMs = 2000;
const pollForMs = 10 * 60_000;

/** Polls the thread for the run's first reply until it appears or the run ends; calls `onReply` once. */
const watch = (thread: () => string | undefined, sent: string, onReply: OnReply, ended: Promise<unknown>) => {
  let over = false;
  ended.finally(() => (over = true));
  return (async () => {
    const until = Date.now() + pollForMs;
    while (!over && Date.now() < until) {
      await Bun.sleep(pollEveryMs);
      const id = thread();
      if (over || !id) continue;
      const shown = await run(["thread", "show", "--json", "--messages", "20", id]);
      if (shown.code !== 0) continue;
      const text = firstReply((JSON.parse(shown.stdout) as { messages: Shown[] }).messages, sent);
      if (text) return onReply(text);
    }
  })();
};

const statuses: Record<number, Reply["status"]> = { 0: "completed", 1: "failed", 2: "waiting" };

/** Runs the t3 CLI with optional stdin; stderr lines can be watched as they arrive. */
export const run = async (args: string[], stdin?: string, onStderrLine?: (line: string) => void) => {
  const proc = Bun.spawn([t3Bin, ...args], {
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderrLines: string[] = [];
  const stderr = (async () => {
    let buffer = "";
    for await (const chunk of proc.stderr.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        stderrLines.push(line);
        onStderrLine?.(line);
      }
    }
    if (buffer) stderrLines.push(buffer);
  })();
  const stdout = await new Response(proc.stdout).text();
  const code = await proc.exited;
  await stderr;
  return { code, stdout: stdout.trim(), stderr: stderrLines };
};

const reply = (result: Awaited<ReturnType<typeof run>>): Reply => {
  const status = statuses[result.code] ?? "failed";
  const errors = result.stderr.filter((l) => !/^Thread \S+$/.test(l)).join("\n").trim();
  return { status, text: status === "completed" ? result.stdout : errors || result.stdout };
};

export const t3: T3 = {
  async start(project, title, message, onThread, onReply) {
    let started: Promise<void> | undefined;
    let threadId: string | undefined;
    const running = run(startArgs(project, title), message, (line) => {
      const id = /^Thread (\S+)$/.exec(line)?.[1];
      if (id && !started) {
        threadId = id;
        started = onThread(id);
      }
    });
    const watching = onReply ? watch(() => threadId, message, onReply, running) : undefined;
    const result = await running;
    await started;
    await watching;
    return reply(result);
  },

  async send(threadId, message, onReply) {
    const running = run(["thread", "send", "--wait", threadId, "-"], message);
    const watching = onReply ? watch(() => threadId, message, onReply, running) : undefined;
    const result = await running;
    await watching;
    return reply(result);
  },

  async notify(threadId, message) {
    const result = await run(["thread", "send", threadId, "-"], message);
    if (result.code !== 0) throw new Error(`t3 thread send: ${result.stderr.join("\n")}`);
  },

  async show(threadId) {
    const result = await run(["thread", "show", "--json", "--messages", "0", threadId]);
    if (result.code !== 0) throw new Error(`t3 thread show: ${result.stderr.join("\n")}`);
    const { thread } = JSON.parse(result.stdout) as { thread: { title: string; link: string; settled: boolean } };
    return { title: thread.title, link: thread.link, settled: thread.settled };
  },

  async status(threadId) {
    const result = await run(["thread", "show", "--json", "--messages", "0", threadId]);
    if (result.code !== 0) {
      if (notFound(result.stderr, threadId)) return "deleted";
      throw new Error(`t3 thread show: ${result.stderr.join("\n")}`);
    }
    return (JSON.parse(result.stdout) as { thread: { archived: boolean } }).thread.archived ? "archived" : "open";
  },
};
