import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { dir } from "./config";
import type { Secrets } from "./secrets";

/** The app-actor token pair. Linear rotates the refresh token on every refresh. */
type Tokens = { accessToken: string; refreshToken: string; expiresAt: number };

const file = join(dir, "tokens.json");

export const exchange = async (secrets: Secrets, grant: Record<string, string>) => {
  const res = await fetch("https://api.linear.app/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
      ...grant,
    }),
  });
  if (!res.ok) throw new Error(`Linear token endpoint ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  const tokens: Tokens = {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  };
  await Bun.write(file, JSON.stringify(tokens));
  await chmod(file, 0o600);
  return tokens;
};

/** Returns a function that yields a valid access token, refreshing a few minutes early. */
export const accessToken = (secrets: Secrets) => {
  let refreshing: Promise<Tokens> | undefined;
  return async () => {
    const tokens: Tokens = JSON.parse(await Bun.file(file).text());
    if (tokens.expiresAt - Date.now() > 5 * 60_000) return tokens.accessToken;
    refreshing ??= exchange(secrets, {
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
    }).finally(() => (refreshing = undefined));
    return (await refreshing).accessToken;
  };
};
