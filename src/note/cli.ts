// `t3-linear-note <issue id> "<text>"` (bin/t3-linear-note): a status note on a Linear issue,
// posted as the T3 app. A second note on the same issue the same day updates the first.
import { readSecrets } from "../secrets";
import { accessToken } from "../token";
import { noteApi } from "./linear";
import { note } from "./run";
import { noteFile, today } from "./store";

const [identifier, text, ...rest] = process.argv.slice(2);
try {
  if (!identifier || text === undefined || rest.length) throw new Error('usage: t3-linear-note <issue id> "<text>"');
  const result = await note({ api: noteApi(accessToken(await readSecrets())), store: noteFile(), day: today() }, identifier, text);
  console.log(result.url);
} catch (error) {
  console.error(`t3-linear-note: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
