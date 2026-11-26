import { createHmac, timingSafeEqual } from "node:crypto";

/** Linear-Signature is the hex HMAC-SHA256 of the raw body, keyed with the webhook secret. */
export const signed = (raw: string, signature: string | null, secret: string) => {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/** Linear recommends rejecting deliveries whose webhookTimestamp is over a minute off. */
export const fresh = (webhookTimestamp: unknown, now = Date.now()) =>
  typeof webhookTimestamp === "number" && Math.abs(now - webhookTimestamp) <= 60_000;
