import { describe, expect, test } from "bun:test";
import { replyLimit } from "../src/config";
import type { Issue } from "../src/event";
import { toLinear, toThread, workInstruction } from "../src/message";

const issue: Issue = {
  id: "issue-1",
  identifier: "ACC-42",
  title: "Fix the focus ring",
  description: "The composer has no focus ring.",
  url: "https://linear.app/accessibility-labs/issue/ACC-42",
  team: { key: "ACC" },
};

describe("toThread", () => {
  test("carries the commenter, issue id, title, URL and comment", () => {
    expect(toThread({ who: "Ada Lovelace", issue, comment: "@t3code is this fixed yet?", fresh: false, instruct: true })).toBe(
      [
        "Ada Lovelace commented on Linear issue ACC-42: Fix the focus ring",
        "https://linear.app/accessibility-labs/issue/ACC-42",
        "Comment:\n@t3code is this fixed yet?",
        "Your reply goes to the Linear issue. If a decision has already been made, do it without asking. Reply in one line unless you need a decision from Munachi or have a result worth seeing (a PR, a finding, a blocker). If there's nothing new to say, reply with only: On it.",
      ].join("\n\n"),
    );
  });

  test("leaves the instruction out of follow-ups in the same session", () => {
    const text = toThread({ who: "Ada Lovelace", issue, comment: "and the hover state too", fresh: false, instruct: false });
    expect(text).not.toContain(workInstruction);
    expect(text.endsWith("Comment:\nand the hover state too")).toBe(true);
  });

  test("adds the description when it opens a new thread", () => {
    const text = toThread({ who: "Ada Lovelace", issue, comment: "take this", fresh: true, instruct: true });
    expect(text).toContain("Issue description:\nThe composer has no focus ring.");
    expect(text.indexOf("Issue description")).toBeLessThan(text.indexOf("Comment:"));
  });

  test("tells an epic or team thread it got the issue for lack of its own thread, and how to hand it off", () => {
    const epic = toThread({ who: "Ada Lovelace", issue, comment: "take this", fresh: true, via: { kind: "epic", name: "Focus rings" }, instruct: true });
    expect(epic).toContain(
      'This issue has no thread of its own, so it came to you as the epic thread for the Linear project "Focus rings". Do the work here, or hand it off: in the thread that should own it (one you start or pick), run `t3-linear-label ACC-42`. After that, @T3 mentions on this issue go to that thread.',
    );
    expect(epic).toContain("Issue description:\nThe composer has no focus ring.");
    const team = toThread({ who: "Ada Lovelace", issue, comment: "take this", fresh: true, via: { kind: "team", name: "ACC" }, instruct: true });
    expect(team).toContain("so it came to you as the ACC team thread.");
  });

  test("says the issue was delegated when there is no comment", () => {
    const text = toThread({ who: "Ada Lovelace", issue, fresh: true, instruct: true });
    expect(text.startsWith("Ada Lovelace delegated Linear issue ACC-42 to you: Fix the focus ring")).toBe(true);
    expect(text).not.toContain("Comment:");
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
