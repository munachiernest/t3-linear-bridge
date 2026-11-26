// Creates a "T3 › <name>" label that routes issues to a T3 thread.
// Usage: bun run label "<thread link>" "<short name>"
// The link goes in the label's description: Linear caps label names at 80 characters.
import { labelGroup } from "./config";
import { gql } from "./linear";
import { threadFrom } from "./route";
import { readSecrets } from "./secrets";
import { accessToken } from "./token";

const [link = "", name = ""] = process.argv.slice(2).map((a) => a.trim());
const thread = threadFrom([link]);
if (!thread || !name) {
  console.error('Usage: bun run label "https://app.t3.codes/threads/<env>/<thread>" "<short name>"');
  process.exit(1);
}

const token = accessToken(await readSecrets());
const { issueLabels } = await gql<{ issueLabels: { nodes: { id: string; isGroup: boolean }[] } }>(
  token,
  `query($name: String!) { issueLabels(filter: { name: { eq: $name } }) { nodes { id isGroup } } }`,
  { name: labelGroup },
);
const group = issueLabels.nodes.find((l) => l.isGroup);
if (!group) throw new Error(`There's no "${labelGroup}" label group in Linear.`);

await gql(
  token,
  `mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success } }`,
  { input: { name, description: link, parentId: group.id } },
);
console.log(`Created "${labelGroup} › ${name}" for thread ${thread.id}.`);
