import { Router, type IRouter } from "express";
import {
  registerEventWithSideEffects,
  DuplicateEventError,
  InsufficientAvailableUnitsError,
} from "../services/events";
import {
  checkCotizationClosed,
  createOrReturnException,
} from "../services/operational-exceptions";
import { classifyEventDates } from "@workspace/calc";
import { loadCalendarMap } from "../services/calendar";
import { logger } from "../lib/logger";
import { collectErrorChain } from "../lib/errors";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import { parseBody, eventSchema } from "../lib/validation";

const router: IRouter = Router();

router.post("/events", requireRole("operator", "admin"), async (req, res) => {
  try {
    const input = parseBody(res, eventSchema, req.body);
    if (!input) return;
    if (!assertProductAccess(input.productId, res)) return;

    // --- Late-event detection -------------------------------------------
    // Before any financial writes, compute the cotizationBusinessDate the
    // incoming event would receive and check whether that date is already
    // closed for this product. If it is, route to Operational Exceptions
    // instead of writing financial rows, and return HTTP 202.
    const calendar = await loadCalendarMap();
    const dates = classifyEventDates(input.kind, input.receivedAtUtc, calendar);

    const closedFrontier = await checkCotizationClosed(
      input.productId,
      dates.cotizationBusinessDate,
    );

    if (closedFrontier) {
      const exc = await createOrReturnException(
        {
          productId: input.productId,
          externalEventId: input.externalEventId,
          eventKind: input.kind,
          fxPartnerUserId: input.fxPartnerUserId,
          originalRequestBusinessDate: dates.requestBusinessDate,
          originalCotizationBusinessDate: dates.cotizationBusinessDate,
          originalPaymentBusinessDate: dates.paymentBusinessDate,
          receivedAtUtc: input.receivedAtUtc,
          amountBrl: input.brlAmount ?? null,
          units: input.units ?? null,
          payloadSnapshot: input.rawPayload ?? null,
        },
        req.operator!.email,
      );

      res.status(202).json({
        routed_to: "operational_exception",
        exception: {
          id: exc.id,
          productId: exc.productId,
          externalEventId: exc.externalEventId,
          eventKind: exc.eventKind,
          status: exc.status,
          originalCotizationBusinessDate: exc.originalCotizationBusinessDate,
          suggestedCotizationBusinessDate: exc.suggestedCotizationBusinessDate,
          createdAt: exc.createdAt,
        },
      });
      return;
    }
    // --- Normal path -----------------------------------------------------

    const evt = await registerEventWithSideEffects(input);
    res.status(201).json({
      id: evt.id,
      productId: evt.productId,
      kind: evt.kind,
      source: evt.source,
      externalEventId: evt.externalEventId,
      transactionId: evt.transactionId,
      fxPartnerUserId: evt.fxPartnerUserId,
      brlAmount: evt.brlAmount,
      units: evt.units,
      receivedAtUtc: evt.receivedAtUtc.toISOString(),
      requestBusinessDate: evt.requestBusinessDate,
      cotizationBusinessDate: evt.cotizationBusinessDate,
      paymentBusinessDate: evt.paymentBusinessDate,
      status: "pending",
    });
  } catch (e) {
    if (e instanceof DuplicateEventError) {
      res.status(409).json({ error: "duplicate_event", code: "DUPLICATE_EVENT" });
      return;
    }
    if (e instanceof InsufficientAvailableUnitsError) {
      res.status(400).json({
        error: "insufficient_available_units",
        message: e.message,
        requested: e.requested,
        available: e.available,
      });
      return;
    }
    logger.error(
      {
        err: e,
        productId: (req.body as { productId?: unknown })?.productId,
        kind: (req.body as { kind?: unknown })?.kind,
        externalEventId: (req.body as { externalEventId?: unknown })?.externalEventId,
      },
      "event registration failed",
    );
    const fullMsg = collectErrorChain(e);
    if (/Business calendar missing entry for date/i.test(fullMsg)) {
      res.status(400).json({ error: "missing_business_day" });
      return;
    }
    if (/unknown fx-partner user/i.test(fullMsg)) {
      res.status(400).json({ error: "unknown_fx_partner_user" });
      return;
    }
    if (/brlAmount required/i.test(fullMsg)) {
      res.status(400).json({ error: "missing_required_field", message: "brlAmount" });
      return;
    }
    if (/units required/i.test(fullMsg)) {
      res.status(400).json({ error: "missing_required_field", message: "units" });
      return;
    }
    if (/foreign key/i.test(fullMsg) && /product_id|products_id_fk/i.test(fullMsg)) {
      res.status(400).json({ error: "product_not_found" });
      return;
    }
    if (/duplicate key value/i.test(fullMsg) && /external_event_id/i.test(fullMsg)) {
      res.status(409).json({ error: "duplicate_event", code: "DUPLICATE_EVENT" });
      return;
    }
    res.status(500).json({
      error: "internal_error",
      message: "Erro interno ao registrar o evento. Verifique os logs.",
    });
  }
});

export default router;
