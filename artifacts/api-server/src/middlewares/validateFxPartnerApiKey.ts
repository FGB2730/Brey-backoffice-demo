import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

// ---------------------------------------------------------------------------
// API-key authentication for the FX Partner polling endpoint.
//
// Contract:
//   - Header `x-api-key` must equal FX_PARTNER_POLLING_API_KEY, compared with
//     crypto.timingSafeEqual (length-checked first) to prevent timing attacks.
//   - Missing or wrong key → 401 API_KEY_INVALID.
//   - Secret not configured → 503 POLLING_NOT_CONFIGURED (fail closed).
//
// The key comes ONLY from the environment (Replit Secrets). It is never
// logged, never echoed, never read from the request body.
//
// This is intentionally separate from FX_PARTNER_WEBHOOK_SECRET.
// ---------------------------------------------------------------------------

export function validateFxPartnerApiKey(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expectedKey = process.env.FX_PARTNER_POLLING_API_KEY;
  if (!expectedKey || expectedKey.trim() === "") {
    res.status(503).json({ error: "polling_not_configured", code: "POLLING_NOT_CONFIGURED" });
    return;
  }

  const provided = req.headers["x-api-key"];
  if (typeof provided !== "string" || provided.length === 0) {
    res.status(401).json({ error: "api_key_invalid", code: "API_KEY_INVALID" });
    return;
  }

  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expectedKey, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    res.status(401).json({ error: "api_key_invalid", code: "API_KEY_INVALID" });
    return;
  }

  next();
}
