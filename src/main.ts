import { handler } from "./handle";
import { linear } from "./linear";
import { log } from "./log";
import { connect } from "./relay";
import { router } from "./route";
import { sentFile } from "./sent";
import { settler } from "./settle";
import { readSecrets } from "./secrets";
import { t3 } from "./t3";
import { accessToken } from "./token";
import { receiver } from "./webhook";

const secrets = await readSecrets();
const token = accessToken(secrets);
const api = linear(token);
const handle = handler({ linear: api, route: router({ linear: api, t3, sent: sentFile() }), t3 });

const settle = settler({ linear: api, t3 });

connect(secrets.relayToken, receiver(secrets.webhookSecret, { session: handle, issue: settle }));
// Refresh tokens lapse after 30 unused days; touching the token hourly keeps the pair rotating.
setInterval(() => token().catch((e) => log(`token refresh failed: ${e}`)), 60 * 60_000);
log("bridge started");
