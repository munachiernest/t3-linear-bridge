// One choice question to Microsoft-Decision-1: which task does this prompt belong to?
// Request and answer shapes follow wave-like-demo's apps/web/lib/services/decision.ts.
import { fit } from "../config";

export type Decide = (
  state: Record<string, unknown>,
  options: Record<string, string>,
  signal: AbortSignal,
) => Promise<Record<string, number>>;

type Credentials = { endpoint: string; deployment: string; apiKey: string };

export const instructions =
  "The owner sent this prompt to a T3 coding thread. Which open task does the work it asks for belong to? " +
  "Choose 'here' if it continues this thread's own task, another task's id only if that task clearly fits better, " +
  "or 'none' if it is new or unrelated work.";

export const decide = (): Decide => {
  let credentials: Promise<Credentials> | undefined;
  return async (state, options, signal) => {
    credentials ??= Bun.file(fit.decisionFile).json() as Promise<Credentials>;
    const c = await credentials;
    const res = await fetch(`${c.endpoint}/providers/microsoft/v1/systemone`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", accept: "application/json", "api-key": c.apiKey },
      body: JSON.stringify({
        model: c.deployment,
        state,
        questions: { fit: { type: "choice", instructions, criteria: options } },
      }),
    });
    if (!res.ok) throw new Error(`Decision ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { answers?: { fit?: { probabilities?: Record<string, number> } } };
    const probabilities = body.answers?.fit?.probabilities;
    if (!probabilities) throw new Error("Decision answer has no probabilities");
    return probabilities;
  };
};
