// When an issue is completed or canceled, its own thread settles itself. Epic and team
// threads never do. T3's CLI has no settle command; the thread's own t3_thread_organize tool does it.
import type { IssueEvent } from "./event";
import type { Linear } from "./linear";
import { log } from "./log";
import { toSettle } from "./message";
import { epicThread, issueThread, teamThread } from "./route";
import type { T3 } from "./t3";

/** Linear's workflow state types for a closed issue. */
const closed = new Set(["completed", "canceled"]);

export const settler =
  (deps: { linear: Pick<Linear, "routing">; t3: Pick<T3, "notify" | "show"> }) => async (event: IssueEvent) => {
    const issue = event.data;
    if (event.action !== "update" || !event.updatedFrom || !("stateId" in event.updatedFrom)) return;
    if (!closed.has(issue.state.type)) return;
    try {
      const routing = await deps.linear.routing(issue.id);
      const thread = issueThread(routing);
      if (!thread) return;
      const shared = [epicThread(routing), teamThread(routing)].some((t) => t?.id === thread.id);
      if (shared || (await deps.t3.show(thread.id)).settled) return;
      await deps.t3.notify(thread.id, toSettle(issue));
      log(`${issue.identifier} ${issue.state.name} → settling thread ${thread.id}`);
    } catch (error) {
      log(`settling for ${issue.identifier} failed: ${error instanceof Error ? error.message : error}`);
    }
  };
