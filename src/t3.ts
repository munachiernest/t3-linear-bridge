// Runs the `t3 thread` CLI against the T3 Code server on this Mac.
import { t3Bin } from "./config";

/** completed: the agent replied. waiting: it needs an answer in T3. failed: the run ended badly. */
export type Reply = { status: "completed" | "waiting" | "failed"; text: string };

export type T3 = {
  /** Starts a thread; `onThread` gets its id as soon as it exists, before the run ends. */
  start(project: string, title: string, message: string, onThread: (id: string) => Promise<void>): Promise<Reply>;
  send(threadId: string, message: string): Promise<Reply>;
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
  async start(project, title, message, onThread) {
    let started: Promise<void> | undefined;
    const result = await run(
      ["thread", "start", "--wait", "--title", title, project, "-"],
      message,
      (line) => {
        const id = /^Thread (\S+)$/.exec(line)?.[1];
        if (id && !started) started = onThread(id);
      },
    );
    await started;
    return reply(result);
  },

  async send(threadId, message) {
    return reply(await run(["thread", "send", "--wait", threadId, "-"], message));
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
