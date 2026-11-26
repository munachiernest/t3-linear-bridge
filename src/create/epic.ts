// `t3-linear-epic "<name>" [--summary "<one paragraph>"] [--team ACC]` (bin/t3-linear-epic).
// Creates a Linear project with this thread as its epic thread; prints the project URL.
import { claimApi } from "../claim/linear";
import { readSecrets } from "../secrets";
import { sentFile } from "../sent";
import { t3 } from "../t3";
import { accessToken } from "../token";
import { parse } from "./cli";
import { createApi } from "./linear";
import { createEpic } from "./run";

const usage = 'usage: t3-linear-epic "<name>" [--summary "<one paragraph>"] [--team ACC]';
try {
  const { words, flags } = parse(process.argv.slice(2), ["summary", "team"]);
  if (words.length !== 1) throw new Error(usage);
  const token = accessToken(await readSecrets());
  console.log(
    await createEpic({ api: createApi(token), claims: claimApi(token), t3, sent: sentFile() }, process.env, {
      name: words[0]!,
      summary: typeof flags.summary === "string" ? flags.summary : undefined,
      team: (typeof flags.team === "string" ? flags.team : "ACC").toUpperCase(),
    }),
  );
} catch (error) {
  console.error(`t3-linear-epic: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
