# t3-linear-bridge

Mention **@T3** in a Linear issue comment (or delegate the issue to T3) and the comment goes to that issue's T3 Code thread on this Mac. The thread's reply comes back as T3's response in Linear.

## How a mention travels

1. Linear sends an `AgentSessionEvent` webhook to the relay Worker at `https://t3-linear-relay.munachiernesteze.workers.dev/webhook` (`relay/`).
2. The Worker forwards it over the WebSocket the bridge keeps open (`src/relay.ts`) and returns the bridge's status code to Linear. If the Mac is offline, Linear gets 503 and retries after 1 minute, 1 hour and 6 hours.
3. The bridge checks the `Linear-Signature` HMAC and the 60-second timestamp window (`src/webhook.ts`), then posts a thought.
4. It picks the thread (`src/route.ts`), most specific first:
   1. A **T3 › <name>** label: an explicit override. Its description is the thread's link (Linear caps label names at 80 characters).
   2. The issue's own thread: its **T3 Code thread** attachment.
   3. The epic thread: a **T3 epic thread** link on the issue's Linear project.
   4. The team thread: the description of the team's **T3 team thread** label.
   5. A new thread titled exactly `<identifier> <issue title>`, which attaches itself, so every later mention reuses it.

   An epic or team thread is told it can do the work or hand it off by running `t3-linear-label <issue>` in the thread that should own it. Two T3 labels, or a T3 link that doesn't parse, gets an error in Linear and nothing is sent.
5. It runs `t3 thread send --wait` (or `t3 thread start --wait`) and posts the reply as a response, the run's failure as an error, or an elicitation if the thread waits for an answer in T3 (`src/handle.ts`).

When an issue moves to a completed or canceled state, its own thread (the attachment) is asked to settle itself, since T3's CLI has no settle command (`src/settle.ts`). Epic and team threads are never settled. This needs the app's webhook to include the `Issue` resource type.

## Claims: `t3-linear-label`

Run inside a T3 thread (it reads `T3CODE_THREAD_ID`). Installed as `~/.local/bin/t3-linear-label` → `bin/t3-linear-label`. A newer claim replaces the older one.

```sh
t3-linear-label                         # create or rename this thread's "T3 › <title>" label, for manual overrides
t3-linear-label ACC-12 ACC-13           # this thread owns these issues (attachment; a T3 label override comes off)
t3-linear-label --epic "Focus rings"    # this thread is that project's epic thread (name or id)
t3-linear-label --team ACC              # this thread is the ACC team thread
```

## Creating work: `t3-linear-task` and `t3-linear-epic` (`src/create/`)

Run inside a T3 thread, as the T3 app (never the owner's session). The `/task` and `/epic` skills in `~/.agents/skills/` call them.

```sh
t3-linear-task "<title>" [--goal "<why>"] [--done "<done when>"] [--epic "<project>"] [--team ACC] [--start]
t3-linear-epic "<name>" [--summary "<one paragraph>"] [--team ACC]
```

`t3-linear-task` creates the issue in Todo (In Progress with `--start`), with the source thread, goal and done line in its description, in the epic if given; claims it for this thread; and prints the id and URL. `t3-linear-epic` creates the project with the summary, claims this thread as its epic thread, and prints the project URL.

## Status notes: `t3-linear-note <issue id> "<text>"`

Posts a comment on the issue as the T3 app (the bridge's own token), never as the owner, and prints its URL. At most one note per issue per day: a second note the same day replaces the first in place. Today's note per issue is kept in `notes.json` in the bridge's state folder. Installed as `~/.local/bin/t3-linear-note` → `bin/t3-linear-note`.

## Fit review: `t3-fit-review --since <ISO time>` (`src/fit/`)

For the cleanup crew, a few times a day. Installed as `~/.local/bin/t3-fit-review` → `bin/t3-fit-review`.

1. Lists the threads of each mapped project (`projects` in `src/config.ts`) and keeps those active since the given time.
2. Reads each one's latest 40 messages with `t3 thread show --json` and keeps the owner's prompts: user messages that aren't slash commands, under 6 words, or the bridge's own messages. The CLI gives no time per message, so prompts already in the trace are skipped; repeated runs only check new prompts.
3. For each prompt, concurrently: Linear's `semanticSearch` (at most 2 at once, 429s retried) finds up to 8 open issues in the thread's team, and Microsoft-Decision-1 chooses between `here`, those issues, other threads' epics, and `none`. It sees the thread's task, its opening prompt, and the reply the prompt answers.
4. Prints JSON with one entry per suspect prompt: a better-fitting issue or epic at p ≥ 0.75 ("move to ACC-n's thread"), or p(here) < 0.25 ("new task?" or "looks misplaced, take a second look").

Every reviewed prompt adds one line to `~/Library/Logs/t3-fit/decisions.jsonl`, with the prompt kept only as a hash and its first 200 characters (token-like strings redacted).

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
