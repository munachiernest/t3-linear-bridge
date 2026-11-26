import { homedir } from "node:os";
import { join } from "node:path";

const home = homedir();

/** Private state (secrets, tokens). Mode 700, outside any repo. */
export const dir = join(home, "Library/Application Support/t3-linear-bridge");

/** The Cloudflare Worker that Linear posts to; the bridge connects out to it. */
export const relayUrl = "wss://t3-linear-relay.munachiernesteze.workers.dev/connect";

export const installPort = 8791;
export const redirectUri = `http://localhost:${installPort}/callback`;
export const scopes = "read,write,app:mentionable,app:assignable";

export const t3Bin = join(home, ".local/bin/t3");

/**
 * Linear team key → the T3 project that owns its issues: a path inside it, and the ref each new
 * issue thread's own worktree starts from. A new thread never runs in the project root (the
 * owner's working copy) or in another thread's worktree.
 */
export const projects: Record<string, { root: string; base: string }> = {
  ACC: { root: join(home, "Documents/Github/wave-like-demo"), base: "origin/main" },
};

/** Child labels of this Linear label group name the T3 thread an issue routes to. */
export const labelGroup = "T3";

/** A team's thread is the description of this label in that team (teams have no links). */
export const teamLabel = "T3 team thread";

/** A project's (epic's) thread is the project link with this label. */
export const epicLinkLabel = "T3 epic thread";

/** Replies longer than this are cut at a paragraph and link to the thread. */
export const replyLimit = 1500;

/** The fit review of recent prompts (src/fit, `t3-fit-review`). */
export const fit = {
  /** A candidate needs at least this probability to count as a better fit. */
  threshold: 0.75,
  /** Below this probability for "here", a prompt is flagged even without a better fit. */
  lowHere: 0.25,
  minWords: 6,
  candidates: 8,
  /** How many of each active thread's latest messages to read. */
  messagesPerThread: 40,
  concurrency: 6,
  /** Linear's semantic search answers bursts with 429s, so fewer of those run at once. */
  searchConcurrency: 2,
  decisionFile: join(dir, "decision.json"),
  traceFile: join(home, "Library/Logs/t3-fit/decisions.jsonl"),
};
