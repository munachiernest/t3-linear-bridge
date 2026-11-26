// Installs the "T3 Code" app in the workspace as an agent (actor=app).
// Open the printed URL in a browser signed in as a workspace admin.
import { installPort, redirectUri, scopes } from "./config";
import { gql } from "./linear";
import { readSecrets } from "./secrets";
import { exchange } from "./token";

const secrets = await readSecrets();
const state = crypto.randomUUID();
const authorize = new URL("https://linear.app/oauth/authorize");
authorize.search = new URLSearchParams({
  client_id: secrets.clientId,
  redirect_uri: redirectUri,
  response_type: "code",
  scope: scopes,
  state,
  actor: "app",
  prompt: "consent",
}).toString();
console.log(authorize.toString());

const server = Bun.serve({
  port: installPort,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname !== "/callback") return new Response("Not found", { status: 404 });
    const code = url.searchParams.get("code");
    if (url.searchParams.get("state") !== state || !code) {
      return new Response("State mismatch", { status: 400 });
    }
    const tokens = await exchange(secrets, {
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    });
    const me = await gql<{ viewer: { id: string; name: string; displayName: string } }>(
      async () => tokens.accessToken,
      "{ viewer { id name displayName } }",
    );
    console.log(`Installed as ${me.viewer.name} (@${me.viewer.displayName})`);
    setTimeout(() => server.stop(), 100);
    return new Response("T3 Code is installed. You can close this tab.");
  },
});
