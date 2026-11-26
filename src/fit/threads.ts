// Reads threads and their prompts through the supported `t3 thread` CLI.
// `t3 thread show --json` gives each message's role, run id and text, but not its time or
// sender, so the review picks threads by activity and skips prompts it has already seen.
import { run } from "../t3";

export type Thread = { id: string; title: string; link: string; updatedAt: string };
export type Message = { role: string; runId: string; text: string };

export type T3Reader = {
  /** A project's threads; `t3 thread list` leaves archived ones out. */
  threads(project: string): Promise<Thread[]>;
  /** A thread's latest messages, oldest first. */
  messages(threadId: string, count: number): Promise<Message[]>;
};

const json = async <T>(args: string[]): Promise<T> => {
  const result = await run(args);
  if (result.code !== 0) throw new Error(`t3 ${args.slice(0, 2).join(" ")}: ${result.stderr.join("\n")}`);
  return JSON.parse(result.stdout) as T;
};

export const t3Reader: T3Reader = {
  async threads(project) {
    const list = await json<{ threadId: string; title: string; link: string; updatedAt: string }[]>([
      "thread", "list", "--project", project, "--json",
    ]);
    return list.map((t) => ({ id: t.threadId, title: t.title, link: t.link, updatedAt: t.updatedAt }));
  },

  async messages(threadId, count) {
    const shown = await json<{ messages: Message[] }>(["thread", "show", "--json", "--messages", String(count), threadId]);
    return shown.messages;
  },
};

/** Messages the bridge itself sends to threads (src/message.ts), which aren't the owner's prompts. */
const bridgeMessage =
  /^(?:.+ (?:commented on|delegated) Linear issue [A-Z][A-Z0-9]*-\d+|Linear asked you to stop this work|Linear issue [A-Z][A-Z0-9]*-\d+ \(.*\) moved to )/;

/** An owner's prompt worth checking: not a slash command, not too short, not sent by the bridge. */
export const isPrompt = (message: Message, minWords: number) => {
  const text = message.text.trim();
  return (
    message.role === "user" &&
    !text.startsWith("/") &&
    !bridgeMessage.test(text) &&
    text.split(/\s+/).filter(Boolean).length >= minWords
  );
};
