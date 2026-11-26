// Linear calls for `t3-linear-task` and `t3-linear-epic`, made as the T3 app, never as the owner.
import { gql, type Token } from "../linear";
import { Refusal } from "../refusal";

export type State = { id: string; name: string; type: string; position: number };

export type CreateApi = {
  team(key: string): Promise<{ id: string; states: State[] }>;
  createIssue(input: {
    teamId: string;
    title: string;
    description: string;
    stateId: string;
    projectId?: string;
  }): Promise<{ id: string; identifier: string; url: string }>;
  createProject(input: { teamId: string; name: string; description?: string; content?: string }): Promise<{ id: string; url: string }>;
};

export const createApi = (token: Token): CreateApi => ({
  async team(key) {
    const data = await gql<{ teams: { nodes: { id: string; states: { nodes: State[] } }[] } }>(
      token,
      `query($key: String!) { teams(first: 1, filter: { key: { eq: $key } }) {
        nodes { id states(first: 50) { nodes { id name type position } } } } }`,
      { key },
    );
    const team = data.teams.nodes[0];
    if (!team) throw new Refusal(`there's no Linear team with the key ${key}.`);
    return { id: team.id, states: team.states.nodes };
  },

  async createIssue({ teamId, title, description, stateId, projectId }) {
    const data = await gql<{ issueCreate: { issue: { id: string; identifier: string; url: string } } }>(
      token,
      `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id identifier url } } }`,
      { input: { teamId, title, description, stateId, ...(projectId ? { projectId } : {}) } },
    );
    return data.issueCreate.issue;
  },

  async createProject({ teamId, name, description, content }) {
    const data = await gql<{ projectCreate: { project: { id: string; url: string } } }>(
      token,
      `mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { project { id url } } }`,
      { input: { teamIds: [teamId], name, ...(description ? { description } : {}), ...(content ? { content } : {}) } },
    );
    return data.projectCreate.project;
  },
});
