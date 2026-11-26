// Turns one agent-session event into a T3 run and posts the outcome to Linear.
import type { AgentSessionEvent } from "./event";
import type { Linear } from "./linear";
import { log } from "./log";
import { toLinear, toThread } from "./message";
import { Refusal } from "./refusal";
import type { Router } from "./route";

export const handler = (deps: { linear: Linear; route: Router }) => async (event: AgentSessionEvent) => {
  const session = event.agentSession;
  const say = (type: "thought" | "response" | "error" | "elicitation", body: string, ephemeral = false) =>
    deps.linear.activity(session.id, { type, body }, ephemeral);

  try {
    const issue = session.issue;
    if (!issue) return await say("error", "T3 Code only works on issues.");

    if (event.agentActivity?.signal === "stop") {
      return await say(
        "response",
        "The bridge can't stop a T3 run from Linear. Stop it in T3 Code if it's still going.",
      );
    }

    await say("thought", "Sending this to T3 Code…", true);

    const prompt = event.action === "prompted" ? event.agentActivity : undefined;
    const who = prompt?.user.name ?? session.creator?.name ?? "Someone";
    const comment = prompt ? (prompt.content.body ?? "") : session.comment?.body;

    const { thread, reply } = await deps.route({
      issue,
      compose: (context) => toThread({ who, issue, comment, ...context }),
      onThread: (t) => deps.linear.addUrl(session.id, t.link, "T3 Code thread"),
    });
    log(`${issue.identifier} → thread ${thread.id}: ${reply.status}`);

    if (reply.status === "completed") await say("response", toLinear(reply.text, thread.link));
    else if (reply.status === "waiting") {
      await say("elicitation", `The thread is waiting for an answer in T3 Code: ${thread.link}`);
    } else await say("error", `The T3 run failed: ${reply.text || "no details"}\n\n${thread.link}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`session ${session.id} failed: ${message}`);
    await say("error", error instanceof Refusal ? message : `The bridge failed: ${message}`).catch((e) => log(`error activity failed: ${e}`));
  }
};
