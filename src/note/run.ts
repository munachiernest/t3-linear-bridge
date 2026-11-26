// What `t3-linear-note <issue> "<text>"` does: one T3 note per issue per day.
import { Refusal } from "../refusal";
import type { NoteApi } from "./linear";
import type { NoteStore } from "./store";

export const note = async (deps: { api: NoteApi; store: NoteStore; day: string }, identifier: string, text: string) => {
  const body = text.trim();
  if (!body) throw new Refusal("the note is empty.");
  const issueId = await deps.api.issue(identifier);
  const earlier = await deps.store.get(issueId);
  if (earlier?.day === deps.day) {
    const updated = await deps.api.update(earlier.commentId, body);
    if (updated) return { action: "updated" as const, url: updated.url };
  }
  const created = await deps.api.create(issueId, body);
  await deps.store.set(issueId, { day: deps.day, commentId: created.id });
  return { action: "posted" as const, url: created.url };
};
