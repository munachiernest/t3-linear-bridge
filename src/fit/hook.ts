// Claude Code UserPromptSubmit hook (registered in ~/.claude/settings.json).
// Reads the hook input on stdin, runs the fit check, and in route mode adds context.
// It always exits 0 and never prints a block decision, so the prompt always goes through.
import { fit, projects, t3Bin } from "../config";
import { readSecrets } from "../secrets";
import { accessToken } from "../token";
import { check, type Deps } from "./check";
import { decide } from "./decide";
import { fitLinear } from "./linear";
import { append } from "./trace";

// Last resort: whatever happens, leave well inside the hook's timeout.
setTimeout(() => process.exit(0), fit.budgetMs + 700).unref();

const link: Deps["link"] = async (threadId, signal) => {
  const proc = Bun.spawn([t3Bin, "thread", "show", "--json", "--messages", "0", threadId], {
    stdout: "pipe",
    stderr: "ignore",
  });
  signal.addEventListener("abort", () => proc.kill());
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error("t3 thread show failed");
  return (JSON.parse(out) as { thread: { link: string } }).thread.link;
};

/** The team whose T3 project holds this directory, through git so worktrees count too. */
const teamOf: Deps["teamOf"] = async (cwd) => {
  const proc = Bun.spawn(["git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const common = (await new Response(proc.stdout).text()).trim().replace(/\/\.git$/, "");
  if ((await proc.exited) !== 0) return null;
  return Object.entries(projects).find(([, root]) => root === common)?.[0] ?? null;
};

const input = (await Bun.stdin.json()) as { prompt?: string; cwd?: string };
const prompt = input.prompt ?? "";
const threadId = process.env.T3CODE_THREAD_ID;
let result: Awaited<ReturnType<typeof check>> = {};
try {
  const token = accessToken(await readSecrets());
  result = await check({ prompt, threadId, cwd: input.cwd ?? process.cwd() }, { linear: fitLinear(token), decide: decide(), link, teamOf });
} catch (error) {
  // Setup failed before the check could trace itself (e.g. unreadable secrets): trace it here.
  const reason = error instanceof Error ? error.message : String(error);
  result = threadId
    ? {
        trace: {
          threadId,
          task: null,
          claims: { epics: [], teams: [] },
          team: null,
          candidates: [],
          probabilities: {},
          choice: null,
          action: "error",
          mode: fit.mode,
          latencyMs: 0,
          reason,
        },
      }
    : {};
}
if (result.context) {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: result.context } }));
}
if (result.trace) await append(prompt, result.trace).catch((e) => console.error(`t3-fit: trace: ${e}`));
process.exit(0);
