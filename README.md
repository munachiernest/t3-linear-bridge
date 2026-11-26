# t3-linear-bridge

Mention **@T3** in a Linear issue comment (or delegate the issue to T3) and the comment goes to that issue's T3 Code thread on this Mac. The thread's reply comes back as T3's response in Linear.

## How a mention travels

1. Linear sends an `AgentSessionEvent` webhook to the relay Worker at `https://t3-linear-relay.munachiernesteze.workers.dev/webhook` (`relay/`).
2. The Worker forwards it over the WebSocket the bridge keeps open (`src/relay.ts`) and returns the bridge's status code to Linear. If the Mac is offline, Linear gets 503 and retries after 1 minute, 1 hour and 6 hours.
3. The bridge checks the `Linear-Signature` HMAC and the 60-second timestamp window (`src/webhook.ts`), then posts a thought.
4. It finds the thread from the issue's **T3 Code thread** attachment, whose URL is the thread's `https://app.t3.codes/threads/<env>/<thread>` link. With no attachment, it starts a thread in the team's project (`projects` in `src/config.ts`) and attaches it (`src/route.ts`).
5. It runs `t3 thread send --wait` (or `t3 thread start --wait`) and posts the reply as a response, the run's failure as an error, or an elicitation if the thread waits for an answer in T3 (`src/handle.ts`).

To link an existing thread to an issue, add an attachment to the issue whose URL is the thread's link.

## Files outside the repo

- Secrets and tokens: `~/Library/Application Support/t3-linear-bridge/` (folder mode 700, files 600).
- Log: `~/Library/Logs/t3-linear-bridge.log`.
- launchd agent: `~/Library/LaunchAgents/com.munachi.t3-linear-bridge.plist` (a copy of `launchd/`).

## Run it

```sh
launchctl kickstart -k gui/$(id -u)/com.munachi.t3-linear-bridge   # restart
launchctl bootout gui/$(id -u)/com.munachi.t3-linear-bridge         # stop until next login
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.munachi.t3-linear-bridge.plist  # start again
bun test && bun run check
cd relay && bunx wrangler deploy                                     # redeploy the Worker
```

`bun run install-app` reinstalls the Linear app (actor=app) if its token is ever revoked.
