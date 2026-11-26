// Text that crosses the bridge: Linear → T3 thread, and the thread's reply → Linear.
import { replyLimit } from "./config";
import type { Issue } from "./event";

type Incoming = {
  /** Who wrote the comment, or delegated the issue. */
  who: string;
  issue: Issue;
  /** The comment, or undefined when the issue was delegated without one. */
  comment?: string;
  /** True when the thread hasn't had this issue before, so it needs the issue's description. */
  fresh: boolean;
};

export const toThread = ({ who, issue, comment, fresh }: Incoming) => {
  const parts = [
    comment === undefined
      ? `${who} delegated Linear issue ${issue.identifier} to you: ${issue.title}`
      : `${who} commented on Linear issue ${issue.identifier}: ${issue.title}`,
    issue.url,
  ];
  if (fresh && issue.description?.trim()) parts.push(`Issue description:\n${issue.description.trim()}`);
  if (comment !== undefined) parts.push(`Comment:\n${comment.trim()}`);
  parts.push("Your reply is posted to the Linear issue, so keep it to a few short paragraphs.");
  return parts.join("\n\n");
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
