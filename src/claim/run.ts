// What `t3-linear-label` does for the T3 thread it runs in (T3CODE_THREAD_ID).
// A newer claim replaces the older one for the same issue, project or team.
import { labelGroup, teamLabel } from "../config";
import { Refusal } from "../refusal";
import { threadFrom } from "../route";
import type { T3 } from "../t3";
import type { ClaimApi } from "./linear";

type Deps = { api: ClaimApi; t3: Pick<T3, "show"> };
type Env = Record<string, string | undefined>;

const nameLimit = 80; // Linear's cap on label names.

/** The thread this command runs in. */
const current = async (deps: Deps, env: Env) => {
  const id = env.T3CODE_THREAD_ID?.trim();
  if (!id) throw new Refusal("run this inside a T3 thread (T3CODE_THREAD_ID isn't set).");
  return { id, ...(await deps.t3.show(id)) };
};

const labelName = (title: string) => {
  const name = title.trim().replace(/\s+/g, " ");
  return name.length <= nameLimit ? name : `${name.slice(0, nameLimit - 1).trimEnd()}…`;
};

/** Makes sure "T3 › <thread title>" exists for this thread, renamed when the title changed. */
export const labelThread = async (deps: Deps, env: Env) => {
  const thread = await current(deps, env);
  const name = labelName(thread.title);
  const group = await deps.api.group();
  const label = group.children.find((l) => l.description?.trim() === thread.link);
  if (!label) await deps.api.createLabel({ name, description: thread.link, parentId: group.id });
  else if (label.name !== name) await deps.api.updateLabel(label.id, { name });
  return `${labelGroup} › ${name}`;
};

/** This thread owns these issues: it becomes each one's attachment, and any T3 label override comes off. */
export const claimIssues = async (deps: Deps, env: Env, identifiers: string[]) => {
  const thread = await current(deps, env);
  const group = await deps.api.group();
  for (const identifier of identifiers) {
    const issue = await deps.api.issue(identifier);
    const threads = issue.attachments.filter((a) => threadFrom([a.url]));
    for (const a of threads) if (a.url !== thread.link) await deps.api.detach(a.id);
    if (!threads.some((a) => a.url === thread.link)) await deps.api.attach(issue.id, thread);
    const kept = issue.labels.filter((l) => l.parentId !== group.id);
    if (kept.length < issue.labels.length) await deps.api.setLabels(issue.id, kept.map((l) => l.id));
  }
  return `"${thread.title}" now owns ${identifiers.join(", ")}.`;
};

/** This thread is the epic thread for a Linear project. */
export const claimEpic = async (deps: Deps, env: Env, nameOrId: string) => {
  const thread = await current(deps, env);
  const project = await deps.api.project(nameOrId);
  for (const link of project.links) if (link.url !== thread.link) await deps.api.removeLink(link.id);
  if (!project.links.some((l) => l.url === thread.link)) await deps.api.addLink(project.id, thread.link);
  return `"${thread.title}" is now the epic thread for the project "${project.name}".`;
};

/** This thread is a team's thread. */
export const claimTeam = async (deps: Deps, env: Env, key: string) => {
  const thread = await current(deps, env);
  const team = await deps.api.team(key);
  if (!team.label) await deps.api.createLabel({ name: teamLabel, description: thread.link, teamId: team.id });
  else if (team.label.description?.trim() !== thread.link) {
    await deps.api.updateLabel(team.label.id, { description: thread.link });
  }
  return `"${thread.title}" is now the ${key} team thread.`;
};
