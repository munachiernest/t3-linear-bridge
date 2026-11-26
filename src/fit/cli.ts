// `t3-fit-review --since <ISO time>` (bin/t3-fit-review): for the cleanup crew.
// Prints JSON with one entry per prompt that looks like it belongs to another task.
import { readSecrets } from "../secrets";
import { accessToken } from "../token";
import { decide } from "./decide";
import { fitLinear } from "./linear";
import { review } from "./review";
import { t3Reader } from "./threads";
import { append, seen } from "./trace";

const [flag, value, ...rest] = process.argv.slice(2);
const since = new Date(value ?? "");
if (flag !== "--since" || rest.length || Number.isNaN(since.getTime())) {
  console.error("usage: t3-fit-review --since <ISO time>, e.g. --since 2026-11-25T08:00:00Z");
  process.exit(1);
}

const started = performance.now();
const report = await review(since, {
  t3: t3Reader,
  linear: fitLinear(accessToken(await readSecrets())),
  decide: decide(),
  seen: await seen(),
});
await append(report.lines);
const { lines: _, ...summary } = report;
console.log(JSON.stringify({ since: since.toISOString(), runMs: Math.round(performance.now() - started), ...summary }, null, 2));
