// `t3-linear-task "<title>" [--goal "<why>"] [--done "<how to tell it's done>"] [--epic "<project>"] [--team ACC] [--start]`
// (bin/t3-linear-task). Creates an issue owned by this thread; prints "<id> <url>".
import { claimApi } from "../claim/linear";
import { readSecrets } from "../secrets";
import { sentFile } from "../sent";
import { t3 } from "../t3";
import { accessToken } from "../token";
import { parse } from "./cli";
import { createApi } from "./linear";
import { createTask } from "./run";

const usage = 'usage: t3-linear-task "<title>" [--goal "<why>"] [--done "<done when>"] [--epic "<project>"] [--team ACC] [--start]';
try {
  const { words, flags } = parse(process.argv.slice(2), ["goal", "done", "epic", "team"], ["start"]);
  if (words.length !== 1) throw new Error(usage);
  const token = accessToken(await readSecrets());
  const str = (name: string) => (typeof flags[name] === "string" ? (flags[name] as string) : undefined);
  console.log(
    await createTask({ api: createApi(token), claims: claimApi(token), t3, sent: sentFile() }, process.env, {
      title: words[0]!,
      goal: str("goal"),
      done: str("done"),
      epic: str("epic"),
      team: (str("team") ?? "ACC").toUpperCase(),
      start: flags.start === true,
    }),
  );
} catch (error) {
  console.error(`t3-linear-task: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
