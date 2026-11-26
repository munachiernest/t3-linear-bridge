// Which threads already have an issue's context (URL, description, instructions), so it's
// sent once per thread and issue. Kept in the bridge's state folder.
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { dir } from "./config";

export type Sent = {
  has(threadId: string, issueId: string): Promise<boolean>;
  add(threadId: string, issueId: string): Promise<void>;
  remove(threadId: string, issueId: string): Promise<void>;
};

const key = (threadId: string, issueId: string) => `${threadId} ${issueId}`;

export const sentFile = (file = join(dir, "sent.json")): Sent => {
  let cache: Promise<Record<string, string>> | undefined;
  const load = () =>
    (cache ??= Bun.file(file)
      .exists()
      .then(async (exists) => (exists ? ((await Bun.file(file).json()) as Record<string, string>) : {})));
  const save = async (all: Record<string, string>) => {
    await Bun.write(file, JSON.stringify(all, null, 2));
    await chmod(file, 0o600);
  };
  return {
    async has(threadId, issueId) {
      return key(threadId, issueId) in (await load());
    },
    async add(threadId, issueId) {
      const all = await load();
      all[key(threadId, issueId)] = new Date().toISOString();
      await save(all);
    },
    async remove(threadId, issueId) {
      const all = await load();
      delete all[key(threadId, issueId)];
      await save(all);
    },
  };
};
