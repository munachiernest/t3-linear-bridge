// Linear GraphQL calls the bridge makes as the app user.
import { labelGroup } from "./config";

export type Token = () => Promise<string>;

export type Activity = {
  type: "thought" | "response" | "error" | "elicitation";
  body: string;
};

export type Linear = {
  activity(sessionId: string, content: Activity, ephemeral?: boolean): Promise<void>;
  addUrl(sessionId: string, url: string, label: string): Promise<void>;
  /** The issue's labels in the T3 group, and its attachments. */
  routing(issueId: string): Promise<{ labels: Label[]; attachments: Attachment[] }>;
  attach(issueId: string, thread: { id: string; link: string }): Promise<void>;
  detach(attachmentId: string): Promise<void>;
};

export type Attachment = { id: string; url: string };

/** A "T3 › <name>" label. Its description holds the thread's link, since names stop at 80 characters. */
export type Label = { name: string; description: string | null };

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
    const data = await gql<{
      issue: {
        labels: { nodes: (Label & { parent: { name: string } | null })[] };
        attachments: { nodes: Attachment[] };
      };
    }>(
      token,
      `query($id: String!) { issue(id: $id) {
        labels(first: 100) { nodes { name description parent { name } } }
        attachments(first: 100) { nodes { id url } }
      } }`,
      { id },
    );
    return {
      labels: data.issue.labels.nodes
        .filter((l) => l.parent?.name === labelGroup)
        .map(({ name, description }) => ({ name, description })),
      attachments: data.issue.attachments.nodes,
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
});
