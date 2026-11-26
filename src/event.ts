// The parts of Linear's AgentSessionEventWebhookPayload the bridge reads.

export type Issue = {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  url: string;
  team: { key: string };
};

type User = { id: string; name: string };

export type AgentSessionEvent = {
  type: "AgentSessionEvent";
  action: "created" | "prompted";
  webhookTimestamp: number;
  agentSession: {
    id: string;
    issue?: Issue | null;
    comment?: { id: string; body: string } | null;
    creator?: User | null;
  };
  agentActivity?: {
    content: { type: string; body?: string };
    signal?: string | null;
    user: User;
  } | null;
};

/** The parts of Linear's Issue data-change webhook the bridge reads. */
export type IssueEvent = {
  type: "Issue";
  action: "create" | "update" | "remove";
  webhookTimestamp: number;
  data: { id: string; identifier: string; title: string; state: { name: string; type: string } };
  /** For updates: the previous values of the fields that changed. */
  updatedFrom?: Record<string, unknown> | null;
};

export type LinearEvent = AgentSessionEvent | IssueEvent;
