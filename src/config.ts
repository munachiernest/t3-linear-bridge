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

/** Linear team key → a path inside the T3 project that owns its issues. */
export const projects: Record<string, string> = {
  ACC: join(home, "Documents/Github/wave-like-demo"),
};

/** Child labels of this Linear label group name the T3 thread an issue routes to. */
export const labelGroup = "T3";

/** A team's thread is the description of this label in that team (teams have no links). */
export const teamLabel = "T3 team thread";

/** A project's (epic's) thread is the project link with this label. */
export const epicLinkLabel = "T3 epic thread";

/** Replies longer than this are cut at a paragraph and link to the thread. */
export const replyLimit = 1500;

/**
 * The fit check on each prompt sent to a T3 thread (src/fit). "shadow" runs and logs the check
 * without changing the prompt; "route" adds context pointing the thread at a better-fitting task.
 */
export const fit = {
  mode: "shadow" as "shadow" | "route",
  /** A candidate needs at least this probability to take the work. */
  threshold: 0.75,
  /** The whole check must finish within this, or the prompt goes through unchanged. */
  budgetMs: 1800,
  minWords: 6,
  candidates: 8,
  decisionFile: join(dir, "decision.json"),
  traceFile: join(home, "Library/Logs/t3-fit/decisions.jsonl"),
};
