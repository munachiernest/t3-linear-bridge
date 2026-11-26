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
