// Linear GraphQL calls the bridge makes as the app user.

export type Token = () => Promise<string>;

export type Activity = {
  type: "thought" | "response" | "error" | "elicitation";
  body: string;
};

export type Linear = {
  activity(sessionId: string, content: Activity, ephemeral?: boolean): Promise<void>;
  addUrl(sessionId: string, url: string, label: string): Promise<void>;
  attachmentUrls(issueId: string): Promise<string[]>;
  attach(issueId: string, thread: { id: string; link: string }): Promise<void>;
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

  async attachmentUrls(id) {
    const data = await gql<{ issue: { attachments: { nodes: { url: string }[] } } }>(
      token,
      `query($id: String!) { issue(id: $id) { attachments(first: 100) { nodes { url } } } }`,
      { id },
    );
    return data.issue.attachments.nodes.map((a) => a.url);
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
});
