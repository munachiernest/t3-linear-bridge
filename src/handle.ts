// Turns one agent-session event into a T3 run and posts the outcome to Linear.
import type { AgentSessionEvent } from "./event";
import type { Linear } from "./linear";
import { log } from "./log";
import { toLinear, toStop, toThread } from "./message";
import { Refusal } from "./refusal";
import { live, type Router } from "./route";
import type { T3 } from "./t3";

type Deps = { linear: Linear; route: Router; t3: Pick<T3, "notify" | "status"> };

export const handler = (deps: Deps) => async (event: AgentSessionEvent) => {
  const session = event.agentSession;
  const say = (type: "thought" | "response" | "error" | "elicitation", body: string, ephemeral = false) =>
    deps.linear.activity(session.id, { type, body }, ephemeral);

  try {
    const issue = session.issue;
    if (!issue) return await say("error", "T3 Code only works on issues.");

    if (event.agentActivity?.signal === "stop") {
      // Queued, never an interrupt: the thread finishes its current step first.
      const note = (text: string) => say("thought", text);
      const found = await live(issue.id, await deps.linear.routing(issue.id), deps, note);
      if (!found) return await say("response", "No T3 thread works on this issue, so there was nothing to stop.");
      await deps.t3.notify(found.thread.id, toStop(issue.identifier));
      log(`${issue.identifier} stop → queued for thread ${found.thread.id}`);
      return await say(
        "response",
        `Stop queued for the [T3 thread](${found.thread.link}). It will finish its current step, stop and post a short status there.`,
      );
    }

    await say("thought", "Sending this to T3 Code…", true);

    const prompt = event.action === "prompted" ? event.agentActivity : undefined;
    const who = prompt?.user.name ?? session.creator?.name ?? "Someone";
    const comment = prompt ? (prompt.content.body ?? "") : session.comment?.body;

    // The first reply closes the session as soon as it arrives (Linear completes a session on a
    // `response`); later work in the thread reports through its own Linear skill, not here.
    let link = "";
    let responded = false;
    const respond = async (text: string) => {
      if (responded) return;
      responded = true;
      await say("response", toLinear(text, link));
    };

    const { thread, reply } = await deps.route({
      issue,
      compose: (context) => toThread({ who, issue, comment, ...context, instruct: event.action === "created" }),
      onThread: (t) => {
        link = t.link;
        return deps.linear.addUrl(session.id, t.link, "T3 Code thread");
      },
      note: (text) => say("thought", text),
      onReply: respond,
    });
    log(`${issue.identifier} → thread ${thread.id}: ${reply.status}${responded ? " (replied early)" : ""}`);

    if (reply.status === "completed") await respond(reply.text || "On it.");
    else if (reply.status === "waiting") {
      await say("elicitation", `The thread is waiting for an answer in T3 Code: ${thread.link}`);
    } else await say("error", `The T3 run failed: ${reply.text || "no details"}\n\n${thread.link}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`session ${session.id} failed: ${message}`);
    await say("error", error instanceof Refusal ? message : `The bridge failed: ${message}`).catch((e) => log(`error activity failed: ${e}`));
  }
};
