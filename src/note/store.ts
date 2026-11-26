// Today's T3 note on each issue, so there's at most one a day. Kept in the bridge's state folder.
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { dir } from "../config";

export type Noted = { day: string; commentId: string };

export type NoteStore = {
  get(issueId: string): Promise<Noted | undefined>;
  set(issueId: string, noted: Noted): Promise<void>;
};

export const noteFile = (file = join(dir, "notes.json")): NoteStore => {
  const load = async () => {
    const f = Bun.file(file);
    return (await f.exists()) ? ((await f.json()) as Record<string, Noted>) : {};
  };
  return {
    async get(issueId) {
      return (await load())[issueId];
    },
    async set(issueId, noted) {
      const all = await load();
      all[issueId] = noted;
      await Bun.write(file, JSON.stringify(all, null, 2));
      await chmod(file, 0o600);
    },
  };
};

/** The owner's local calendar day, e.g. 2026-11-26. */
export const today = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
