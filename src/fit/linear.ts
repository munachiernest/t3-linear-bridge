// Linear reads for the fit check: this thread's task and claims, and candidate tasks.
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

export type Overview = {
  /** Open issues that match the prompt, best first, from Linear's semantic search. */
  matches: Task[];
  /** Team keys whose "T3 team thread" label holds each link. */
  teamClaims: { team: string; link: string }[];
  /** Projects whose "T3 epic thread" link points at each thread. */
  epicClaims: { project: string; link: string }[];
};

export type FitLinear = {
  overview(prompt: string, signal: AbortSignal): Promise<Overview>;
  /** The issue whose "T3 Code thread" attachment is this thread. */
  task(link: string, signal: AbortSignal): Promise<Task | null>;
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

const short = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

const toTask = (i: IssueNode): Task => ({
  id: i.identifier,
  title: i.title,
  team: i.team.key,
  project: i.project?.name ?? null,
  description: short(i.description),
  thread: threadFrom(i.attachments.nodes.map((a) => a.url))?.link ?? null,
});

export const fitLinear = (token: Token, request: typeof gql = gql): FitLinear => ({
  async overview(prompt, signal) {
    const [search, claims] = await Promise.all([
      request<{ semanticSearch: { results: { issue: IssueNode | null }[] } }>(
        token,
        `query($q: String!) { semanticSearch(query: $q, maxResults: 20, types: [issue],
          filters: { issues: { state: { type: { nin: ["completed", "canceled"] } } } }) {
          results { issue { ${issueFields} } } }`,
        { q: prompt.slice(0, 1000) },
        signal,
      ),
      request<{
        issueLabels: { nodes: { description: string | null; team: { key: string } | null }[] };
        projects: { nodes: { name: string; externalLinks: { nodes: { url: string; label: string }[] } }[] };
      }>(
        token,
        `query($teamLabel: String!) {
          issueLabels(first: 50, filter: { name: { eq: $teamLabel } }) { nodes { description team { key } } }
          projects(first: 100) { nodes { name externalLinks(first: 20) { nodes { url label } } } } }`,
        { teamLabel },
        signal,
      ),
    ]);
    return {
      matches: search.semanticSearch.results.flatMap((r) => (r.issue ? [toTask(r.issue)] : [])),
      teamClaims: claims.issueLabels.nodes.flatMap((l) =>
        l.team && l.description ? [{ team: l.team.key, link: l.description.trim() }] : [],
      ),
      epicClaims: claims.projects.nodes.flatMap((p) =>
        p.externalLinks.nodes.filter((l) => l.label === epicLinkLabel).map((l) => ({ project: p.name, link: l.url })),
      ),
    };
  },

  async task(link, signal) {
    const data = await request<{ attachmentsForURL: { nodes: { issue: IssueNode }[] } }>(
      token,
      `query($url: String!) { attachmentsForURL(url: $url) { nodes { issue { ${issueFields} } } }`,
      { url: link },
      signal,
    );
    const issue = data.attachmentsForURL.nodes[0]?.issue;
    return issue ? toTask(issue) : null;
  },
});
