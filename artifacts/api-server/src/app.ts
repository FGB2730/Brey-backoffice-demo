import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import fxPartnerWebhookRouter from "./routes/fx-partner-webhook";
import fxPartnerPollingRouter from "./routes/fx-partner-polling";
import { logger } from "./lib/logger";

const app: Express = express();
// Disable auto-ETag so a successful POST followed by an immediate GET on the
// same collection never returns 304 with a stale empty body in the browser.
app.set("etag", false);

app.use((_req, res, next) => {
  // Belt-and-suspenders: tell the browser not to cache any /api response.
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// CORS allowlist. Production origins MUST be provided explicitly via
// ALLOWED_ORIGINS (comma-separated). We never combine a wildcard origin with
// credentials. In non-production we additionally allow localhost and Replit
// preview hosts so the dev workflow works without configuration.
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const allowDevOrigins = process.env.NODE_ENV !== "production";

function isAllowedOrigin(origin: string): boolean {
  if (allowedOrigins.includes(origin)) return true;
  if (!allowDevOrigins) return false;
  try {
    const { hostname } = new URL(origin);
    if (hostname === "localhost" || hostname === "127.0.0.1") return true;
    if (
      hostname.endsWith(".replit.dev") ||
      hostname.endsWith(".repl.co") ||
      hostname.endsWith(".replit.app") ||
      hostname.endsWith(".worf.replit.dev") ||
      hostname.endsWith(".picard.replit.dev")
    ) {
      return true;
    }
  } catch {
    /* malformed Origin header — treat as not allowed */
  }
  return false;
}

app.use(
  cors({
    credentials: true,
    origin(origin, callback) {
      // Same-origin and non-browser requests have no Origin header.
      if (!origin) return callback(null, true);
      if (isAllowedOrigin(origin)) return callback(null, true);
      // Reject by omitting CORS headers (no thrown error → no 500). The
      // browser blocks the response; server-to-server callers are unaffected.
      return callback(null, false);
    },
  }),
);
// Inbound FX Partner webhook — public, HMAC-authenticated. Mounted BEFORE the
// JSON body parser so the HMAC middleware sees the exact raw bytes.
app.use(
  "/api/webhooks",
  express.raw({ type: "application/json", limit: "100kb" }),
  fxPartnerWebhookRouter,
);

// FX Partner polling — public, api-key authenticated, read-only.
app.use("/api/fx-partner", fxPartnerPollingRouter);

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));

app.use("/api", router);

// 404 fallback for /api/* — return JSON, never HTML, so the operator UI's
// friendlyError parser can render a sensible Portuguese message.
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "not_found", message: "Endpoint não encontrado." });
});

// Global JSON error handler. We MUST NOT leak Express's default HTML error
// page (which includes raw SQL / stack traces) — the Phase 2 spec forbids
// raw HTML/JSON/stacktraces in the operator UI.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err, url: req.url, method: req.method }, "unhandled route error");
  if (res.headersSent) return;
  const e = err as { type?: string; status?: number; statusCode?: number } | null;
  // Body parser: payload exceeds the configured limit.
  if (e?.type === "entity.too.large" || e?.status === 413 || e?.statusCode === 413) {
    res.status(413).json({
      error: "payload_too_large",
      message: "A requisição excede o tamanho máximo permitido.",
    });
    return;
  }
  // Body parser: malformed JSON.
  if (e?.type === "entity.parse.failed" || e?.status === 400 || e?.statusCode === 400) {
    res.status(400).json({
      error: "invalid_json",
      message: "Corpo da requisição inválido (JSON malformado).",
    });
    return;
  }
  // Never expose raw SQL, stack traces, or driver-level details to the
  // operator UI — the Phase 2 spec forbids it. The full error stays in
  // server logs (above); the client receives a fixed Portuguese message.
  res.status(500).json({
    error: "internal_error",
    message: "Erro interno ao processar a requisição. Verifique os logs do servidor.",
  });
});

export default app;
