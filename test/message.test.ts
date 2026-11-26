import { describe, expect, test } from "bun:test";
import { replyLimit } from "../src/config";
import type { Issue } from "../src/event";
import { toLinear, toThread } from "../src/message";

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
    expect(toThread({ who: "Ada Lovelace", issue, comment: "@t3code is this fixed yet?", fresh: false })).toBe(
      [
        "Ada Lovelace commented on Linear issue ACC-42: Fix the focus ring",
        "https://linear.app/accessibility-labs/issue/ACC-42",
        "Comment:\n@t3code is this fixed yet?",
        "Your reply is posted to the Linear issue, so keep it to a few short paragraphs.",
      ].join("\n\n"),
    );
  });

  test("adds the description when it opens a new thread", () => {
    const text = toThread({ who: "Ada Lovelace", issue, comment: "take this", fresh: true });
    expect(text).toContain("Issue description:\nThe composer has no focus ring.");
    expect(text.indexOf("Issue description")).toBeLessThan(text.indexOf("Comment:"));
  });

  test("says the issue was delegated when there is no comment", () => {
    const text = toThread({ who: "Ada Lovelace", issue, fresh: true });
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
