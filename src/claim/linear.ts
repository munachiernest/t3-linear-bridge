// Linear calls for claims: where `t3-linear-label` records which thread owns what.
import { epicLinkLabel, labelGroup, teamLabel } from "../config";
import { type Attachment, gql, linear, type Token } from "../linear";
import { Refusal } from "../refusal";

export type Named = { id: string; name: string; description: string | null };
export type Link = { id: string; url: string };

export type ClaimApi = {
  /** The workspace "T3" label group and its child labels. */
  group(): Promise<{ id: string; children: Named[] }>;
  createLabel(input: { name: string; description: string; parentId?: string; teamId?: string }): Promise<void>;
  updateLabel(id: string, input: { name?: string; description?: string }): Promise<void>;
  /** An issue by identifier (e.g. ACC-12), with its attachments and each label's group. */
  issue(identifier: string): Promise<{ id: string; attachments: Attachment[]; labels: { id: string; parentId: string | null }[] }>;
  setLabels(issueId: string, labelIds: string[]): Promise<void>;
  attach(issueId: string, thread: { id: string; link: string }): Promise<void>;
  detach(attachmentId: string): Promise<void>;
  /** A project by id or exact name (any case), with its "T3 epic thread" links. */
  project(nameOrId: string): Promise<{ id: string; name: string; links: Link[] }>;
  addLink(projectId: string, url: string): Promise<void>;
  removeLink(id: string): Promise<void>;
  /** A team by key, with its "T3 team thread" label if it has one. */
  team(key: string): Promise<{ id: string; label: Named | null }>;
};

type Project = { id: string; name: string; externalLinks: { nodes: (Link & { label: string })[] } };
const projectFields = `id name externalLinks(first: 50) { nodes { id url label } }`;
const epicLinks = (p: Project) => p.externalLinks.nodes.filter((l) => l.label === epicLinkLabel);

export const claimApi = (token: Token): ClaimApi => {
  const { attach, detach } = linear(token);
  return {
    attach,
    detach,

    async group() {
      // Two small queries: nesting children inside a label search is over Linear's complexity limit.
      const found = await gql<{ issueLabels: { nodes: { id: string; isGroup: boolean }[] } }>(
        token,
        `query($name: String!) { issueLabels(first: 10, filter: { name: { eq: $name } }) { nodes { id isGroup } } }`,
        { name: labelGroup },
      );
      const group = found.issueLabels.nodes.find((l) => l.isGroup);
      if (!group) throw new Error(`There's no "${labelGroup}" label group in Linear.`);
      const children = await gql<{ issueLabels: { nodes: Named[] } }>(
        token,
        `query($id: ID!) { issueLabels(first: 250, filter: { parent: { id: { eq: $id } } }) { nodes { id name description } } }`,
        { id: group.id },
      );
      return { id: group.id, children: children.issueLabels.nodes };
    },

    async createLabel(input) {
      await gql(token, `mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success } }`, { input });
    },

    async updateLabel(id, input) {
      await gql(
        token,
        `mutation($id: String!, $input: IssueLabelUpdateInput!) { issueLabelUpdate(id: $id, input: $input) { success } }`,
        { id, input },
      );
    },

    async issue(identifier) {
      const { issue } = await gql<{
        issue: {
          id: string;
          attachments: { nodes: Attachment[] };
          labels: { nodes: { id: string; parent: { id: string } | null }[] };
        };
      }>(
        token,
        `query($id: String!) { issue(id: $id) {
          id attachments(first: 50) { nodes { id url } } labels(first: 50) { nodes { id parent { id } } }
        } }`,
        { id: identifier },
      );
      return {
        id: issue.id,
        attachments: issue.attachments.nodes,
        labels: issue.labels.nodes.map((l) => ({ id: l.id, parentId: l.parent?.id ?? null })),
      };
    },

    async setLabels(id, labelIds) {
      await gql(
        token,
        `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`,
        { id, input: { labelIds } },
      );
    },

    async project(nameOrId) {
      let found: Project[];
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nameOrId)) {
        const data = await gql<{ project: Project }>(token, `query($id: String!) { project(id: $id) { ${projectFields} } }`, {
          id: nameOrId,
        });
        found = [data.project];
      } else {
        const data = await gql<{ projects: { nodes: Project[] } }>(
          token,
          `query($name: String!) { projects(first: 10, filter: { name: { eqIgnoreCase: $name } }) { nodes { ${projectFields} } } }`,
          { name: nameOrId },
        );
        found = data.projects.nodes;
      }
      if (found.length === 0) throw new Refusal(`there's no Linear project named "${nameOrId}".`);
      if (found.length > 1) {
        throw new Refusal(
          `${found.length} Linear projects are named "${nameOrId}" (${found.map((p) => p.id).join(", ")}). Use the project's id.`,
        );
      }
      const project = found[0]!;
      return { id: project.id, name: project.name, links: epicLinks(project) };
    },

    async addLink(projectId, url) {
      await gql(
        token,
        `mutation($input: EntityExternalLinkCreateInput!) { entityExternalLinkCreate(input: $input) { success } }`,
        { input: { projectId, url, label: epicLinkLabel } },
      );
    },

    async removeLink(id) {
      await gql(token, `mutation($id: String!) { entityExternalLinkDelete(id: $id) { success } }`, { id });
    },

    async team(key) {
      const data = await gql<{ teams: { nodes: { id: string; labels: { nodes: Named[] } }[] } }>(
        token,
        `query($key: String!, $label: String!) { teams(first: 1, filter: { key: { eq: $key } }) {
          nodes { id labels(first: 1, filter: { name: { eq: $label } }) { nodes { id name description } } }
        } }`,
        { key, label: teamLabel },
      );
      const team = data.teams.nodes[0];
      if (!team) throw new Refusal(`there's no Linear team with the key ${key}.`);
      return { id: team.id, label: team.labels.nodes[0] ?? null };
    },
  };
};
