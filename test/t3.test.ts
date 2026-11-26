import { describe, expect, test } from "bun:test";
import { notFound } from "../src/t3";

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
