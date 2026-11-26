// Linear reads for the fit review: a thread's task, the epic and team claims, and candidate tasks.
import { epicLinkLabel, teamLabel } from "../config";
import { gql, type Token } from "../linear";
import { threadFrom } from "../route";

export type Task = {
  id: string;
  title: string;
  team: string;
  project: string | null;
  description: string;
  /** The task's T3 thread link, if it has one. */
  thread: string | null;
};

export type Claims = {
  /** Team keys whose "T3 team thread" label holds each link. */
  teams: { team: string; link: string }[];
  /** Projects whose "T3 epic thread" link points at each thread. */
  epics: { project: string; link: string }[];
};

export type FitLinear = {
  claims(): Promise<Claims>;
  /** Open issues that match the prompt, best first, from Linear's semantic search. */
  search(prompt: string): Promise<Task[]>;
  /** The issue whose "T3 Code thread" attachment is this thread. */
  task(link: string): Promise<Task | null>;
};

type IssueNode = {
  identifier: string;
  title: string;
  description: string | null;
  team: { key: string };
  project: { name: string } | null;
  attachments: { nodes: { url: string }[] };
};

const issueFields = `identifier title description team { key } project { name } attachments(first: 10) { nodes { url } } }`;

/** Retries Linear's rate-limit answer (HTTP 429) a few times, backing off. */
export const patiently = async <T>(call: () => Promise<T>, waits = [2000, 5000, 10000]): Promise<T> => {
  for (const wait of waits) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof Error && /^Linear 429\b/.test(error.message))) throw error;
      await Bun.sleep(wait);
    }
  }
  return call();
};

const short = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

const toTask = (i: IssueNode): Task => ({
  id: i.identifier,
  title: i.title,
  team: i.team.key,
  project: i.project?.name ?? null,
  description: short(i.description),
  thread: threadFrom(i.attachments.nodes.map((a) => a.url))?.link ?? null,
});

export const fitLinear = (token: Token): FitLinear => ({
  async claims() {
    const data = await gql<{
      issueLabels: { nodes: { description: string | null; team: { key: string } | null }[] };
      projects: { nodes: { name: string; externalLinks: { nodes: { url: string; label: string }[] } }[] };
    }>(
      token,
      `query($teamLabel: String!) {
        issueLabels(first: 50, filter: { name: { eq: $teamLabel } }) { nodes { description team { key } } }
        projects(first: 100) { nodes { name externalLinks(first: 20) { nodes { url label } } } } }`,
      { teamLabel },
    );
    return {
      teams: data.issueLabels.nodes.flatMap((l) =>
        l.team && l.description ? [{ team: l.team.key, link: l.description.trim() }] : [],
      ),
      epics: data.projects.nodes.flatMap((p) =>
        p.externalLinks.nodes.filter((l) => l.label === epicLinkLabel).map((l) => ({ project: p.name, link: l.url })),
      ),
    };
  },

  async search(prompt) {
    const data = await patiently(() => gql<{ semanticSearch: { results: { issue: IssueNode | null }[] } }>(
      token,
      `query($q: String!) { semanticSearch(query: $q, maxResults: 20, types: [issue],
        filters: { issues: { state: { type: { nin: ["completed", "canceled"] } } } }) {
        results { issue { ${issueFields} } } }`,
      { q: prompt.slice(0, 1000) },
    ));
    return data.semanticSearch.results.flatMap((r) => (r.issue ? [toTask(r.issue)] : []));
  },

  async task(link) {
    const data = await patiently(() => gql<{ attachmentsForURL: { nodes: { issue: IssueNode }[] } }>(
      token,
      `query($url: String!) { attachmentsForURL(url: $url) { nodes { issue { ${issueFields} } } }`,
      { url: link },
    ));
    const issue = data.attachmentsForURL.nodes[0]?.issue;
    return issue ? toTask(issue) : null;
  },
});
