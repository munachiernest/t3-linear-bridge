# t3-linear-bridge

Mention **@T3** in a Linear issue comment (or delegate the issue to T3) and the comment goes to that issue's T3 Code thread on this Mac. The thread's reply comes back as T3's response in Linear.

## How a mention travels

1. Linear sends an `AgentSessionEvent` webhook to the relay Worker at `https://t3-linear-relay.munachiernesteze.workers.dev/webhook` (`relay/`).
2. The Worker forwards it over the WebSocket the bridge keeps open (`src/relay.ts`) and returns the bridge's status code to Linear. If the Mac is offline, Linear gets 503 and retries after 1 minute, 1 hour and 6 hours.
3. The bridge checks the `Linear-Signature` HMAC and the 60-second timestamp window (`src/webhook.ts`), then posts a thought.
4. It picks the thread (`src/route.ts`):
   - A **T3 › <name>** label wins. Its description is the thread's link, `https://app.t3.codes/threads/<env>/<thread>`; Linear caps label names at 80 characters, too short for a link. The issue's attachment is then replaced to match.
   - Otherwise the issue's **T3 Code thread** attachment, whose URL is the thread's link.
   - Otherwise a new thread in the team's project (`projects` in `src/config.ts`), which is then attached.
   - Two T3 labels, or a T3 label without a thread link, gets an error in Linear and nothing is sent.
5. It runs `t3 thread send --wait` (or `t3 thread start --wait`) and posts the reply as a response, the run's failure as an error, or an elicitation if the thread waits for an answer in T3 (`src/handle.ts`).

## Pick a thread with a label

Make the label once per thread, from its link (in T3: the thread's link, e.g. from `t3 thread show --json <id>`):

```sh
bun run label "https://app.t3.codes/threads/<env>/<thread>" "Chief of Staff"
```

Then add **T3 › Chief of Staff** to any issue from Linear's label picker. The next mention of @T3 on that issue goes to that thread.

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
