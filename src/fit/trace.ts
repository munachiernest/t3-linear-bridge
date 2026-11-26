// One JSONL line per prompt, for reviewing the check and for fine-tuning later.
// The prompt is kept as a hash plus its first 200 characters, with token-like strings redacted.
import { createHash } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { fit } from "../config";
import type { Trace } from "./check";

const secretLike =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|lin_(?:api|oauth|wh)_[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[abprs]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]+|[A-Za-z0-9_-]{40,})\b/g;

export const redact = (text: string) => text.replace(secretLike, "[redacted]");

export const line = (prompt: string, trace: Trace, time = new Date()) =>
  JSON.stringify({
    time: time.toISOString(),
    ...trace,
    promptHash: createHash("sha256").update(prompt).digest("hex"),
    promptStart: redact(prompt.slice(0, 200)),
  });

export const append = async (prompt: string, trace: Trace, file = fit.traceFile) => {
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${line(prompt, trace)}\n`, { mode: 0o600 });
};
