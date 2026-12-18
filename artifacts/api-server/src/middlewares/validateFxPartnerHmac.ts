import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

// ---------------------------------------------------------------------------
// HMAC authentication for the inbound FX Partner webhook.
//
// Contract (shared with FX Partner out-of-band):
//   - Header `x-fx-partner-signature`: hex-encoded HMAC-SHA256 of the EXACT raw
//     request body bytes, keyed with the shared secret FX_PARTNER_WEBHOOK_SECRET.
//   - Header `x-fx-partner-timestamp`: Unix epoch seconds of the send time.
//     Rejected when it deviates more than 5 minutes from server time.
//   - Optional IP allowlist via FX_PARTNER_WEBHOOK_IP_ALLOWLIST (comma-separated).
//     Skipped entirely when the env var is unset or empty.
//
// The secret comes ONLY from the environment (Replit Secrets). It is never
// logged, never echoed, never read from the request.
//
// This middleware expects req.body to be a Buffer (express.raw). It never
// parses JSON — that is the route handler's job after authentication.
// ---------------------------------------------------------------------------

export const FX_PARTNER_SIGNATURE_HEADER = "x-fx-partner-signature";
export const FX_PARTNER_TIMESTAMP_HEADER = "x-fx-partner-timestamp";

const MAX_SKEW_SECONDS = 5 * 60;

const headerValue = (req: Request, name: string): string | null => {
  const v = req.headers[name];
  if (typeof v === "string" && v.length > 0) return v;
  return null;
};

const normalizeIp = (ip: string): string => ip.replace(/^::ffff:/, "");

export function validateFxPartnerHmac(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const secret = process.env.FX_PARTNER_WEBHOOK_SECRET;
  if (!secret || secret.trim() === "") {
    // Fail closed. Never accept unsigned traffic because of a missing config.
    res.status(503).json({ error: "webhook_not_configured", code: "WEBHOOK_NOT_CONFIGURED" });
    return;
  }

  // Optional IP allowlist (secondary defense; HMAC is the primary gate).
  const allowlistRaw = process.env.FX_PARTNER_WEBHOOK_IP_ALLOWLIST;
  if (allowlistRaw && allowlistRaw.trim() !== "") {
    const allowlist = allowlistRaw.split(",").map((s) => s.trim()).filter(Boolean);
    const ip = normalizeIp(req.ip ?? "");
    if (!allowlist.includes(ip)) {
      res.status(401).json({ error: "ip_not_allowed", code: "IP_NOT_ALLOWED" });
      return;
    }
  }

  // Anti-replay: timestamp must be present, numeric, and within ±5 minutes.
  const tsRaw = headerValue(req, FX_PARTNER_TIMESTAMP_HEADER);
  const ts = tsRaw !== null ? Number(tsRaw) : NaN;
  if (!Number.isFinite(ts)) {
    res.status(401).json({ error: "timestamp_expired", code: "TIMESTAMP_EXPIRED" });
    return;
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - ts) > MAX_SKEW_SECONDS) {
    res.status(401).json({ error: "timestamp_expired", code: "TIMESTAMP_EXPIRED" });
    return;
  }

  // Signature over the exact raw body bytes.
  const signature = headerValue(req, FX_PARTNER_SIGNATURE_HEADER);
  if (!signature) {
    res.status(401).json({ error: "hmac_invalid", code: "HMAC_INVALID" });
    return;
  }
  const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");

  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (
    sigBuf.length !== expBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expBuf)
  ) {
    res.status(401).json({ error: "hmac_invalid", code: "HMAC_INVALID" });
    return;
  }

  next();
}
