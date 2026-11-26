import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { fresh, signed } from "../src/signature";
import { receiver } from "../src/webhook";

const secret = "lin_wh_test_secret";
const sign = (body: string, key = secret) => createHmac("sha256", key).update(body).digest("hex");

describe("signed", () => {
  const body = JSON.stringify({ type: "AgentSessionEvent", action: "created" });

  test("accepts the HMAC of the raw body", () => {
    expect(signed(body, sign(body), secret)).toBe(true);
  });

  test("rejects a signature made with another secret", () => {
    expect(signed(body, sign(body, "other"), secret)).toBe(false);
  });

  test("rejects a body changed after signing, even if it parses the same", () => {
    const reformatted = JSON.stringify(JSON.parse(body), null, 2);
    expect(signed(reformatted, sign(body), secret)).toBe(false);
  });

  test("rejects a missing, short or non-hex signature", () => {
    expect(signed(body, null, secret)).toBe(false);
    expect(signed(body, sign(body).slice(0, 10), secret)).toBe(false);
    expect(signed(body, "zz".repeat(32), secret)).toBe(false);
  });
});

describe("fresh", () => {
  const now = 1_800_000_000_000;
  test("allows up to a minute either way", () => {
    expect(fresh(now - 60_000, now)).toBe(true);
    expect(fresh(now + 30_000, now)).toBe(true);
  });
  test("rejects older deliveries and missing timestamps", () => {
    expect(fresh(now - 60_001, now)).toBe(false);
    expect(fresh(undefined, now)).toBe(false);
  });
});

describe("receiver", () => {
  const event = (overrides: object = {}) =>
    JSON.stringify({
      type: "AgentSessionEvent",
      action: "created",
      webhookTimestamp: Date.now(),
      agentSession: { id: "s1" },
      ...overrides,
    });

  test("hands a signed, fresh event to the handler once per delivery id", () => {
    const handled: unknown[] = [];
    const receive = receiver(secret, { session: async (e) => void handled.push(e), issue: async () => {} });
    const body = event();
    const headers = { "linear-signature": sign(body), "linear-delivery": "d1" };
    expect(receive({ headers, body })).toBe(200);
    expect(receive({ headers, body })).toBe(200);
    expect(handled).toHaveLength(1);
  });

  test("returns 401 for a bad signature or a stale timestamp, without handling", () => {
    const handled: unknown[] = [];
    const receive = receiver(secret, { session: async (e) => void handled.push(e), issue: async (e) => void handled.push(e) });
    const body = event();
    expect(receive({ headers: { "linear-signature": sign(body, "x") }, body })).toBe(401);
    const stale = event({ webhookTimestamp: Date.now() - 120_000 });
    expect(receive({ headers: { "linear-signature": sign(stale) }, body: stale })).toBe(401);
    expect(handled).toHaveLength(0);
  });

  test("hands Issue events to the issue handler", () => {
    const sessions: unknown[] = [];
    const issues: unknown[] = [];
    const receive = receiver(secret, { session: async (e) => void sessions.push(e), issue: async (e) => void issues.push(e) });
    const body = JSON.stringify({ type: "Issue", action: "update", webhookTimestamp: Date.now(), data: {} });
    expect(receive({ headers: { "linear-signature": sign(body) }, body })).toBe(200);
    expect(issues).toHaveLength(1);
    expect(sessions).toHaveLength(0);
  });
});
