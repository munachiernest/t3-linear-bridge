import { describe, expect, test } from "bun:test";
import { replyLimit } from "../src/config";
import type { Issue } from "../src/event";
import { replyLine, toLinear, toThread, workInstruction, workspaceLine } from "../src/message";

const issue: Issue = {
  id: "issue-1",
  identifier: "ACC-42",
  title: "Fix the focus ring",
  description: "The composer has no focus ring.",
  url: "https://linear.app/accessibility-labs/issue/ACC-42",
  team: { key: "ACC" },
};

describe("toThread", () => {
  test("the first message about an issue carries its context, the comment, then the instructions", () => {
    expect(toThread({ who: "Ada Lovelace", issue, comment: "@t3code is this fixed yet?", first: true })).toBe(
      [
        "Ada Lovelace commented on Linear issue ACC-42: Fix the focus ring",
        "https://linear.app/accessibility-labs/issue/ACC-42",
        "Issue description:\nThe composer has no focus ring.",
        "Comment:\n@t3code is this fixed yet?",
        "If a decision has already been made, do it without asking. Reply in one line unless you need a decision from Munachi or have a result worth seeing (a PR, a finding, a blocker). If there's nothing new to say, reply with only: On it.",
        "Work only in this thread's own checkout. Never edit or commit in another thread's worktree; to build on another branch, branch from it here.",
        "Your reply is posted to the Linear issue, so keep it to a few short paragraphs.",
      ].join("\n\n"),
    );
  });

  test("a later mention carries only who commented, on which issue, and the comment", () => {
    expect(toThread({ who: "Ada Lovelace", issue, comment: "and the hover state too", first: false })).toBe(
      "Ada Lovelace commented on Linear issue ACC-42: Fix the focus ring\n\nComment:\nand the hover state too",
    );
    const later = toThread({ who: "Ada Lovelace", issue, comment: "x", first: false, via: { kind: "epic", name: "Focus rings" } });
    for (const repeated of [issue.url, "Issue description", workInstruction, workspaceLine, replyLine, "no thread of its own"]) {
      expect(later).not.toContain(repeated);
    }
  });

  test("tells an epic or team thread it got the issue for lack of its own thread, and how to hand it off", () => {
    const epic = toThread({ who: "Ada Lovelace", issue, comment: "take this", first: true, via: { kind: "epic", name: "Focus rings" } });
    expect(epic).toContain(
      'This issue has no thread of its own, so it came to you as the epic thread for the Linear project "Focus rings". Do the work here, or hand it off: in the thread that should own it (one you start or pick), run `t3-linear-label ACC-42`. After that, @T3 mentions on this issue go to that thread.',
    );
    expect(epic.indexOf("no thread of its own")).toBeLessThan(epic.indexOf("Issue description"));
    const team = toThread({ who: "Ada Lovelace", issue, comment: "take this", first: true, via: { kind: "team", name: "ACC" } });
    expect(team).toContain("so it came to you as the ACC team thread.");
  });

  test("says the issue was delegated when there is no comment", () => {
    const first = toThread({ who: "Ada Lovelace", issue, first: true });
    expect(first.startsWith("Ada Lovelace delegated Linear issue ACC-42 to you: Fix the focus ring")).toBe(true);
    expect(first).not.toContain("Comment:");
    expect(toThread({ who: "Ada Lovelace", issue, first: false })).toBe("Ada Lovelace delegated Linear issue ACC-42 to you: Fix the focus ring");
  });
});

describe("toLinear", () => {
  const link = "https://app.t3.codes/threads/env/thread";

  test("posts a short reply as is", () => {
    expect(toLinear("  pineapple \n", link)).toBe("pineapple");
  });

  test("cuts a long reply at a paragraph and links the thread", () => {
    const paragraph = "x".repeat(600);
    const text = toLinear([paragraph, paragraph, paragraph].join("\n\n"), link);
    expect(text).toBe(`${paragraph}\n\n${paragraph}\n\n[Full reply in T3 Code](${link})`);
  });

  test("cuts inside a paragraph that is longer than the limit on its own", () => {
    const text = toLinear("y".repeat(replyLimit + 50), link);
    expect(text).toBe(`${"y".repeat(replyLimit)}…\n\n[Full reply in T3 Code](${link})`);
  });
});
