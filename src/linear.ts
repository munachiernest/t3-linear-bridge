// Linear GraphQL calls the bridge makes as the app user.
import { epicLinkLabel, labelGroup, teamLabel } from "./config";

export type Token = () => Promise<string>;

export type Activity = {
  type: "thought" | "response" | "error" | "elicitation";
  body: string;
};

export type Linear = {
  activity(sessionId: string, content: Activity, ephemeral?: boolean): Promise<void>;
  addUrl(sessionId: string, url: string, label: string): Promise<void>;
  routing(issueId: string): Promise<Routing>;
  attach(issueId: string, thread: { id: string; link: string }): Promise<void>;
  detach(attachmentId: string): Promise<void>;
  /** Takes a label off one issue. */
  removeLabel(issueId: string, labelId: string): Promise<void>;
  /** Removes a project link. */
  removeLink(linkId: string): Promise<void>;
  /** Deletes a label everywhere. */
  deleteLabel(labelId: string): Promise<void>;
};

export type Attachment = { id: string; url: string };

/** A "T3 › <name>" label. Its description holds the thread's link, since names stop at 80 characters. */
export type Label = { id: string; name: string; description: string | null };

/** Everything on an issue that can name its thread, from most to least specific. */
export type Routing = {
  /** The issue's labels in the T3 group. */
  labels: Label[];
  attachments: Attachment[];
  /** The issue's project (epic), with its "T3 epic thread" links. */
  project: { name: string; links: { id: string; url: string }[] } | null;
  /** The team's key, and its "T3 team thread" label, whose description is the thread link. */
  team: { key: string; label: { id: string; description: string | null } | null };
};

export const gql = async <T>(
  token: Token,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> => {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (json.errors?.length || !json.data) {
    throw new Error(`Linear ${res.status}: ${json.errors?.map((e) => e.message).join("; ")}`);
  }
  return json.data;
};

export const linear = (token: Token): Linear => ({
  async activity(agentSessionId, content, ephemeral = false) {
    await gql(
      token,
      `mutation($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success } }`,
      { input: { agentSessionId, content, ephemeral } },
    );
  },

  async addUrl(id, url, label) {
    await gql(
      token,
      `mutation($id: String!, $input: AgentSessionUpdateInput!) { agentSessionUpdate(id: $id, input: $input) { success } }`,
      { id, input: { addedExternalUrls: [{ url, label }] } },
    );
  },

  async routing(id) {
    type Node = Label & { parent: { name: string } | null };
    const { issue } = await gql<{
      issue: {
        labels: { nodes: Node[] };
        attachments: { nodes: Attachment[] };
        project: { name: string; externalLinks: { nodes: { id: string; url: string; label: string }[] } } | null;
        team: { key: string; labels: { nodes: { id: string; description: string | null }[] } };
      };
    }>(
      token,
      `query($id: String!, $teamLabel: String!) { issue(id: $id) {
        labels(first: 50) { nodes { id name description parent { name } } }
        attachments(first: 50) { nodes { id url } }
        project { name externalLinks(first: 50) { nodes { id url label } } }
        team { key labels(first: 1, filter: { name: { eq: $teamLabel } }) { nodes { id description } } }
      } }`,
      { id, teamLabel },
    );
    return {
      labels: issue.labels.nodes
        .filter((l) => l.parent?.name === labelGroup)
        .map(({ id, name, description }) => ({ id, name, description })),
      attachments: issue.attachments.nodes,
      project: issue.project && {
        name: issue.project.name,
        links: issue.project.externalLinks.nodes
          .filter((l) => l.label === epicLinkLabel)
          .map(({ id, url }) => ({ id, url })),
      },
      team: { key: issue.team.key, label: issue.team.labels.nodes[0] ?? null },
    };
  },

  async attach(issueId, thread) {
    await gql(
      token,
      `mutation($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success } }`,
      {
        input: {
          issueId,
          url: thread.link,
          title: "T3 Code thread",
          subtitle: thread.id,
          metadata: { t3ThreadId: thread.id },
        },
      },
    );
  },

  async detach(id) {
    await gql(token, `mutation($id: String!) { attachmentDelete(id: $id) { success } }`, { id });
  },

  async removeLabel(id, labelId) {
    await gql(token, `mutation($id: String!, $labelId: String!) { issueRemoveLabel(id: $id, labelId: $labelId) { success } }`, {
      id,
      labelId,
    });
  },

  async removeLink(id) {
    await gql(token, `mutation($id: String!) { entityExternalLinkDelete(id: $id) { success } }`, { id });
  },

  async deleteLabel(id) {
    await gql(token, `mutation($id: String!) { issueLabelDelete(id: $id) { success } }`, { id });
  },
});
