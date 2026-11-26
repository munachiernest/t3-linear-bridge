// `t3-linear-label` (bin/t3-linear-label). Run inside a T3 thread:
//   t3-linear-label                  make or rename this thread's "T3 › <title>" label, for manual overrides
//   t3-linear-label ACC-12 ACC-13    this thread owns these issues
//   t3-linear-label --epic "<name>"  this thread is that Linear project's epic thread (name or id)
//   t3-linear-label --team ACC       this thread is the ACC team thread
import { readSecrets } from "../secrets";
import { t3 } from "../t3";
import { accessToken } from "../token";
import { claimApi } from "./linear";
import { claimEpic, claimIssues, claimTeam, labelThread } from "./run";

const usage = 'usage: t3-linear-label [ISSUE-ID ...] | --epic "<project>" | --team TEAM';
const [flag, value, ...rest] = process.argv.slice(2);

try {
  const deps = { api: claimApi(accessToken(await readSecrets())), t3 };
  const env = process.env;
  let result: string;
  if (flag === "--epic" || flag === "--team") {
    if (!value?.trim() || rest.length) throw new Error(usage);
    result = flag === "--epic" ? await claimEpic(deps, env, value.trim()) : await claimTeam(deps, env, value.trim().toUpperCase());
  } else {
    const ids = process.argv.slice(2);
    if (ids.some((a) => a.startsWith("-"))) throw new Error(usage);
    result = ids.length ? await claimIssues(deps, env, ids) : await labelThread(deps, env);
  }
  console.log(result);
} catch (error) {
  console.error(`t3-linear-label: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
