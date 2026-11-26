// One JSONL line per reviewed prompt, for checking the review and for fine-tuning later.
// The prompt is kept as a hash plus its first 200 characters, with token-like strings redacted.
import { createHash } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { fit } from "../config";

export type Trace = {
  threadId: string;
  task: { id: string; title: string } | null;
  claims: { epics: string[]; teams: string[] };
  team: string;
  candidates: { id: string; title: string }[];
  probabilities: Record<string, number>;
  choice: string | null;
  action: "ok" | "flag" | "error";
  suggestion?: string;
  reason?: string;
  latencyMs: number;
};

const secretLike =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|lin_(?:api|oauth|wh)_[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[abprs]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]+|[A-Za-z0-9_-]{40,})\b/g;

export const redact = (text: string) => text.replace(secretLike, "[redacted]");

export const hash = (prompt: string) => createHash("sha256").update(prompt).digest("hex");

/** Prompts already reviewed, keyed `<thread id> <prompt hash>`. Errored ones are tried again. */
export const seen = async (file = fit.traceFile) => {
  const f = Bun.file(file);
  if (!(await f.exists())) return new Set<string>();
  const keys = (await f.text())
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { threadId: string; promptHash: string; action: string })
    .filter((l) => l.action !== "error")
    .map((l) => `${l.threadId} ${l.promptHash}`);
  return new Set(keys);
};

export const line = (prompt: string, trace: Trace, time = new Date()) =>
  JSON.stringify({
    time: time.toISOString(),
    source: "review",
    ...trace,
    promptHash: hash(prompt),
    promptStart: redact(prompt.slice(0, 200)),
  });

export const append = async (lines: string[], file = fit.traceFile) => {
  if (!lines.length) return;
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, lines.map((l) => `${l}\n`).join(""), { mode: 0o600 });
};
