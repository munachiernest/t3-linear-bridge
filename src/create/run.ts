// What `t3-linear-task` and `t3-linear-epic` do for the T3 thread they run in.
// The thread then owns what it created: the issue's thread, or the project's epic thread.
import { claimEpic, claimIssues } from "../claim/run";
import type { ClaimApi } from "../claim/linear";
import { Refusal } from "../refusal";
import type { Sent } from "../sent";
import type { T3 } from "../t3";
import type { CreateApi, State } from "./linear";

type Deps = { api: CreateApi; claims: ClaimApi; t3: Pick<T3, "show">; sent: Pick<Sent, "add"> };
type Env = Record<string, string | undefined>;

const descriptionLimit = 255; // Linear's cap on a project's short description.

const thread = async (deps: Deps, env: Env) => {
  const id = env.T3CODE_THREAD_ID?.trim();
  if (!id) throw new Refusal("run this inside a T3 thread (T3CODE_THREAD_ID isn't set).");
  return { id, ...(await deps.t3.show(id)) };
};

/** The team's first state of a type: "unstarted" is Todo, "started" is In Progress. */
const firstOf = (states: State[], type: string) => {
  const state = states.filter((s) => s.type === type).sort((a, b) => a.position - b.position)[0];
  if (!state) throw new Refusal(`the team has no ${type} state.`);
  return state;
};

export type TaskInput = { title: string; goal?: string; done?: string; epic?: string; team: string; start: boolean };

/** Creates an issue owned by this thread; returns "<id> <url>". */
export const createTask = async (deps: Deps, env: Env, input: TaskInput) => {
  const title = input.title.trim();
  if (!title) throw new Refusal("the task needs a title.");
  const source = await thread(deps, env);
  const team = await deps.api.team(input.team);
  const state = firstOf(team.states, input.start ? "started" : "unstarted");
  const project = input.epic ? await deps.claims.project(input.epic) : null;
  const description = [
    `Source thread: [${source.title}](${source.link})`,
    input.goal?.trim(),
    input.done?.trim() && `Done when: ${input.done.trim()}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const issue = await deps.api.createIssue({
    teamId: team.id,
    title,
    description,
    stateId: state.id,
    ...(project ? { projectId: project.id } : {}),
  });
  await claimIssues({ api: deps.claims, t3: deps.t3 }, env, [issue.identifier]);
  // The creating thread has the issue's context already, so mentions send it only the comment.
  await deps.sent.add(source.id, issue.id);
  return `${issue.identifier} ${issue.url}`;
};

export type EpicInput = { name: string; summary?: string; team: string };

/** Creates a Linear project with this thread as its epic thread; returns the project URL. */
export const createEpic = async (deps: Deps, env: Env, input: EpicInput) => {
  const name = input.name.trim();
  if (!name) throw new Refusal("the epic needs a name.");
  const source = await thread(deps, env);
  const team = await deps.api.team(input.team);
  const summary = input.summary?.trim();
  const project = await deps.api.createProject({
    teamId: team.id,
    name,
    ...(summary
      ? { description: summary.length <= descriptionLimit ? summary : `${summary.slice(0, descriptionLimit - 1).trimEnd()}…` }
      : {}),
    content: [summary, `Epic thread: [${source.title}](${source.link})`].filter(Boolean).join("\n\n"),
  });
  await claimEpic({ api: deps.claims, t3: deps.t3 }, env, project.id);
  return project.url;
};
