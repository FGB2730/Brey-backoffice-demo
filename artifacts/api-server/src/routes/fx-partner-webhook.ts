import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db, fxPartnerEvents } from "@workspace/db";
import { classifyEventDates } from "@workspace/calc";
import {
  registerEventWithSideEffects,
  DuplicateEventError,
  InsufficientAvailableUnitsError,
  type EventInputDto,
} from "../services/events";
import {
  checkCotizationClosed,
  createOrReturnException,
} from "../services/operational-exceptions";
import { loadCalendarMap } from "../services/calendar";
import { getConfiguredProductId } from "../middlewares/product-guard";
import { validateFxPartnerHmac } from "../middlewares/validateFxPartnerHmac";
import { logger } from "../lib/logger";
import { collectErrorChain } from "../lib/errors";

// ---------------------------------------------------------------------------
// Inbound FX Partner webhook — POST /api/webhooks/fx-partner
//
// Publicly reachable (no Clerk). Authenticated exclusively by HMAC-SHA256 over
// the raw body (validateFxPartnerHmac). Maps the FX Partner payload to the existing
// EventInputDto and calls registerEventWithSideEffects UNCHANGED.
//
// PII policy (product-owner decision): rawPayload persists ONLY the 7
// allowlisted keys below. cpf, passport, full_name, birth_date, phone and all
// address fields are dropped before any persistence and are NEVER logged.
// ---------------------------------------------------------------------------

const SOURCE = "fx-partner";

// The only payload keys that may ever be persisted (rawPayload allowlist).
const RAW_PAYLOAD_ALLOWLIST = [
  "transaction_id",
  "investment_id",
  "user_id",
  "investment_type",
  "total_fiat_amount",
  "token_amount",
  "contribution_date",
] as const;

const zDecimalString = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === "number" ? String(v) : v))
  .refine((v) => /^\d+(\.\d+)?$/.test(v) && Number(v) > 0, "must be a positive decimal");

const baseSchema = z.object({
  transaction_id: z.string().min(1).max(200),
  user_id: z.string().min(1).max(200),
  investment_type: z.string().min(1),
  investment_id: z.string().max(200).nullish(),
  contribution_date: z.string().max(50).nullish(),
  total_fiat_amount: z.unknown().optional(),
  token_amount: z.unknown().optional(),
});

const buildAckBody = (
  transactionId: string,
  cotizationDate: string,
  paymentDate: string,
) => ({
  status: "accepted",
  transaction_id: transactionId,
  cotization_date: cotizationDate,
  payment_date: paymentDate,
});

// Look up the stored event for an idempotent retry and return the same ACK.
const respondIdempotent = async (
  res: Response,
  productId: string,
  transactionId: string,
): Promise<boolean> => {
  const [existing] = await db
    .select()
    .from(fxPartnerEvents)
    .where(
      and(
        eq(fxPartnerEvents.productId, productId),
        eq(fxPartnerEvents.source, SOURCE),
        eq(fxPartnerEvents.externalEventId, transactionId),
      ),
    )
    .limit(1);
  if (!existing) return false;
  res
    .status(202)
    .json(
      buildAckBody(
        transactionId,
        existing.cotizationBusinessDate,
        existing.paymentBusinessDate,
      ),
    );
  return true;
};

const router: IRouter = Router();

router.post("/fx-partner", validateFxPartnerHmac, async (req: Request, res: Response) => {
  // req.body is a raw Buffer (express.raw) — parse only after HMAC passed.
  let parsedJson: unknown;
  try {
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    parsedJson = JSON.parse(raw.toString("utf8"));
  } catch {
    res.status(400).json({ error: "invalid_payload", code: "INVALID_PAYLOAD" });
    return;
  }

  const base = baseSchema.safeParse(parsedJson);
  if (!base.success) {
    // Never log the payload itself — field names only would still be safe,
    // but we keep it minimal: no payload-derived data in logs.
    res.status(400).json({ error: "invalid_payload", code: "INVALID_PAYLOAD" });
    return;
  }
  const payload = base.data;
  const transactionId = payload.transaction_id;

  // kind mapping — anything unknown is rejected explicitly.
  let kind: "investment" | "redemption";
  if (payload.investment_type === "investment") kind = "investment";
  else if (payload.investment_type === "claim") kind = "redemption";
  else {
    res.status(400).json({
      error: "unknown_investment_type",
      code: "UNKNOWN_INVESTMENT_TYPE",
    });
    return;
  }

  // Source-of-truth rule: exactly one amount field is used per kind.
  let brlAmount: string | null = null;
  let units: string | null = null;
  if (kind === "investment") {
    const amt = zDecimalString.safeParse(payload.total_fiat_amount);
    if (!amt.success) {
      res.status(400).json({ error: "invalid_payload", code: "INVALID_PAYLOAD" });
      return;
    }
    brlAmount = amt.data;
  } else {
    const tok = zDecimalString.safeParse(payload.token_amount);
    if (!tok.success) {
      res.status(400).json({ error: "invalid_payload", code: "INVALID_PAYLOAD" });
      return;
    }
    units = tok.data;
  }

  let productId: string;
  try {
    productId = getConfiguredProductId();
  } catch {
    res.status(500).json({ error: "internal_error", code: "PRODUCT_NOT_CONFIGURED" });
    return;
  }

  // PII redaction: persist ONLY the allowlisted keys. Everything else
  // (cpf, passport, full_name, birth_date, phone, address_*) is dropped here
  // and never reaches the DB or the logs.
  const rawPayload: Record<string, unknown> = {};
  const obj = parsedJson as Record<string, unknown>;
  for (const key of RAW_PAYLOAD_ALLOWLIST) {
    if (key in obj) rawPayload[key] = obj[key];
  }

  const input: EventInputDto = {
    productId,
    kind,
    source: SOURCE,
    // Idempotency alignment: the graceful DuplicateEventError guard keys on
    // (productId, source, externalEventId), so externalEventId = transaction_id.
    externalEventId: transactionId,
    transactionId,
    fxPartnerUserId: payload.user_id,
    brlAmount,
    units,
    receivedAtUtc: new Date().toISOString(),
    rawPayload,
  };

  try {
    // Late-event detection — same flow as the operator route, with a system
    // actor instead of an operator email. Never bypass the exception path.
    const calendar = await loadCalendarMap();
    const dates = classifyEventDates(input.kind, input.receivedAtUtc, calendar);

    const closedFrontier = await checkCotizationClosed(
      productId,
      dates.cotizationBusinessDate,
    );
    if (closedFrontier) {
      const exc = await createOrReturnException(
        {
          productId,
          externalEventId: input.externalEventId,
          eventKind: input.kind,
          fxPartnerUserId: input.fxPartnerUserId,
          originalRequestBusinessDate: dates.requestBusinessDate,
          originalCotizationBusinessDate: dates.cotizationBusinessDate,
          originalPaymentBusinessDate: dates.paymentBusinessDate,
          receivedAtUtc: input.receivedAtUtc,
          amountBrl: input.brlAmount ?? null,
          units: input.units ?? null,
          payloadSnapshot: rawPayload,
        },
        "fx-partner-webhook",
      );
      res.status(202).json({
        status: "routed_to_operational_exception",
        transaction_id: transactionId,
        exception_id: exc.id,
        original_cotization_date: exc.originalCotizationBusinessDate,
      });
      return;
    }

    const evt = await registerEventWithSideEffects(input);
    res
      .status(202)
      .json(
        buildAckBody(
          transactionId,
          evt.cotizationBusinessDate,
          evt.paymentBusinessDate,
        ),
      );
  } catch (e) {
    if (e instanceof DuplicateEventError) {
      // Retry of the same transaction_id — respond idempotently with the
      // SAME ACK body derived from the stored row. No 409, no duplicate.
      if (await respondIdempotent(res, productId, transactionId)) return;
      // Duplicate raised but row not found under source="fx-partner" (e.g. the
      // same externalEventId exists under another source) — surface conflict.
      res.status(409).json({ error: "duplicate_event", code: "DUPLICATE_EVENT" });
      return;
    }
    if (e instanceof InsufficientAvailableUnitsError) {
      res.status(422).json({
        error: "insufficient_units",
        code: "INSUFFICIENT_UNITS",
        requested: e.requested,
        available: e.available,
      });
      return;
    }
    const fullMsg = collectErrorChain(e);
    if (/duplicate key value/i.test(fullMsg) && /transaction_id|external_event_id/i.test(fullMsg)) {
      if (await respondIdempotent(res, productId, transactionId)) return;
    }
    if (/unknown fx-partner user/i.test(fullMsg)) {
      res.status(422).json({ error: "user_not_found", code: "USER_NOT_FOUND" });
      return;
    }
    if (/Business calendar missing entry for date/i.test(fullMsg)) {
      res.status(400).json({ error: "calendar_gap", code: "CALENDAR_GAP" });
      return;
    }
    // No payload data in logs — only the non-PII transaction identifier.
    logger.error(
      { err: e, transactionId },
      "fx-partner webhook event registration failed",
    );
    res.status(500).json({ error: "internal_error", code: "INTERNAL_ERROR" });
  }
});

export default router;
