import { join } from "node:path";
import { dir } from "./config";

/** Credentials written once at setup: the "T3 Code" OAuth app's and the relay's. */
export type Secrets = {
  oauthClientId: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  relayToken: string;
};

export const readSecrets = async (): Promise<Secrets> =>
  JSON.parse(await Bun.file(join(dir, "secrets.json")).text());
