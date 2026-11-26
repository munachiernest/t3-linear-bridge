import { describe, expect, test } from "bun:test";
import type { NoteApi } from "../src/note/linear";
import { note } from "../src/note/run";
import { type Noted, type NoteStore, today } from "../src/note/store";
import { Refusal } from "../src/refusal";

const url = (id: string) => `https://linear.app/x/issue/ACC-12/fix#comment-${id}`;

/** Linear mocked; the store is in memory. */
const fakes = (stored: Record<string, Noted> = {}, gone: string[] = []) => {
  const calls: string[] = [];
  let n = 0;
  const api: NoteApi = {
    issue: async (identifier) => {
      if (identifier !== "ACC-12") throw new Refusal(`there's no Linear issue ${identifier}.`);
      return "issue-12";
    },
    create: async (issueId, body) => {
      const id = `c${++n}`;
      calls.push(`create ${issueId} ${body}`);
      return { id, url: url(id) };
    },
    update: async (id, body) => {
      calls.push(`update ${id} ${body}`);
      return gone.includes(id) ? null : { id, url: url(id) };
    },
  };
  const store: NoteStore = {
    get: async (issueId) => stored[issueId],
    set: async (issueId, noted) => void (stored[issueId] = noted),
  };
  return { api, store, calls, stored };
};

describe("t3-linear-note", () => {
  test("posts the first note of the day and remembers it", async () => {
    const f = fakes();
    expect(await note({ ...f, day: "2026-11-26" }, "ACC-12", "  Scan rerun; 3 findings left. ")).toEqual({ action: "posted", url: url("c1") });
    expect(f.calls).toEqual(["create issue-12 Scan rerun; 3 findings left."]);
    expect(f.stored).toEqual({ "issue-12": { day: "2026-11-26", commentId: "c1" } });
  });

  test("a second note the same day updates the first in place", async () => {
    const f = fakes({ "issue-12": { day: "2026-11-26", commentId: "c9" } });
    expect(await note({ ...f, day: "2026-11-26" }, "ACC-12", "Now 1 finding left.")).toEqual({ action: "updated", url: url("c9") });
    expect(f.calls).toEqual(["update c9 Now 1 finding left."]);
  });

  test("a new day gets a new note", async () => {
    const f = fakes({ "issue-12": { day: "2026-11-25", commentId: "c9" } });
    await note({ ...f, day: "2026-11-26" }, "ACC-12", "Fresh status.");
    expect(f.calls).toEqual(["create issue-12 Fresh status."]);
    expect(f.stored["issue-12"]).toEqual({ day: "2026-11-26", commentId: "c1" });
  });

  test("if today's note was deleted, a new one is posted", async () => {
    const f = fakes({ "issue-12": { day: "2026-11-26", commentId: "c9" } }, ["c9"]);
    expect((await note({ ...f, day: "2026-11-26" }, "ACC-12", "Status.")).action).toBe("posted");
    expect(f.calls).toEqual(["update c9 Status.", "create issue-12 Status."]);
  });

  test("a missing issue or an empty note is refused, and nothing is posted", async () => {
    const f = fakes();
    await expect(note({ ...f, day: "2026-11-26" }, "ACC-999", "x")).rejects.toThrow("there's no Linear issue ACC-999.");
    await expect(note({ ...f, day: "2026-11-26" }, "ACC-12", "   ")).rejects.toThrow("the note is empty.");
    expect(f.calls).toEqual([]);
  });

  test("the day is the local calendar date", () => {
    expect(today(new Date(2026, 10, 26, 23, 59))).toBe("2026-11-26");
    expect(today(new Date(2026, 0, 5, 0, 1))).toBe("2026-01-05");
  });
});
