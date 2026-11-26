import { describe, expect, test } from "bun:test";
import { firstReply, notFound, startArgs } from "../src/t3";

describe("notFound", () => {
  const id = "mcp:47f2ef95-9e3d-43f6-937f-4211e88423f4";
  test("matches T3's thread_not_found messages for that thread", () => {
    expect(notFound([`Thread ${id} was not found.`], id)).toBe(true);
    expect(notFound([`Thread ${id} was not found in project p1.`], id)).toBe(true);
    expect(notFound([`Thread ${id} is no longer available. Did you mean \`x\`?`], id)).toBe(true);
  });
  test("leaves every other failure alone", () => {
    expect(notFound([`Thread ${id} is archived and cannot receive messages.`], id)).toBe(false);
    expect(notFound(["Thread mcp:other was not found."], id)).toBe(false);
    expect(notFound(["Could not reach the T3 Code server at http://127.0.0.1:3773."], id)).toBe(false);
  });
});

describe("firstReply", () => {
  const sent = "Ada commented on Linear issue ACC-42: Fix it\n\nComment:\nadd a hello comment";
  test("finds the first reply in the run the sent message started", () => {
    const messages = [
      { role: "user", runId: "r1", text: "earlier prompt" },
      { role: "assistant", runId: "r1", text: "earlier reply" },
      { role: "user", runId: "r2", text: sent },
      { role: "assistant", runId: "r2", text: "  " },
      { role: "assistant", runId: "r2", text: "On it." },
      { role: "assistant", runId: "r2", text: "Done: the comment is on ACC-42." },
    ];
    expect(firstReply(messages, sent)).toBe("On it.");
  });
  test("is empty while the run hasn't replied, or before the message shows up", () => {
    expect(firstReply([{ role: "user", runId: "r2", text: sent }], sent)).toBeUndefined();
    expect(firstReply([{ role: "user", runId: "r1", text: "earlier" }, { role: "assistant", runId: "r1", text: "old" }], sent)).toBeUndefined();
  });
});

describe("startArgs", () => {
  test("a new issue thread gets a new worktree from the base ref, never the project root or another worktree", () => {
    const args = startArgs({ root: "/Users/me/Documents/Github/wave-like-demo", base: "origin/main" }, "ACC-42 Fix it");
    expect(args).toEqual([
      "thread", "start", "--wait", "--title", "ACC-42 Fix it",
      "--worktree", "origin/main",
      "/Users/me/Documents/Github/wave-like-demo", "-",
    ]);
    expect(args.join(" ")).not.toContain(".t3/worktrees");
  });
});
