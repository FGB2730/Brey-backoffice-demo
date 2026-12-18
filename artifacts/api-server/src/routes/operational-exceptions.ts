import { Router, type IRouter } from "express";
import {
  checkCotizationClosed,
  createOrReturnException,
  listExceptions,
  getException,
  resolveException,
  OperationalExceptionError,
  type ExceptionAction,
} from "../services/operational-exceptions";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess, getConfiguredProductId } from "../middlewares/product-guard";
import { parseBody } from "../lib/validation";
import { logger } from "../lib/logger";
import { z } from "zod";
import { zUuid, zIsoDate } from "../lib/validation";

const router: IRouter = Router();

const resolveSchema = z.object({
  action: z.enum(["roll_forward_next_open", "reject", "escalate_reprocessing"]),
  effectiveCotizationDate: zIsoDate.optional(),
  reason: z.string().max(1000).optional(),
});

// ---------------------------------------------------------------------------
// GET /operational-exceptions
// List all exceptions, optionally filtered by productId, status, eventKind.
// Accessible by viewer, operator, admin (read-only).
// ---------------------------------------------------------------------------
router.get("/operational-exceptions", async (req, res) => {
  try {
    // If the client sends a productId, it must match the configured product.
    // If it is absent, we still enforce the configured product — never return
    // exceptions from another product regardless of what the client omits.
    const queriedProductId = typeof req.query.productId === "string" ? req.query.productId : undefined;
    if (queriedProductId && !assertProductAccess(queriedProductId, res)) return;

    const configuredProductId = getConfiguredProductId();

    const statusParam = typeof req.query.status === "string" ? req.query.status : undefined;
    const eventKind =
      req.query.eventKind === "investment" || req.query.eventKind === "redemption"
        ? req.query.eventKind
        : undefined;

    const validStatuses = [
      "pending_review",
      "approved_next_cotization",
      "rejected",
      "escalated_reprocessing",
    ] as const;

    const status =
      statusParam && validStatuses.includes(statusParam as (typeof validStatuses)[number])
        ? (statusParam as (typeof validStatuses)[number])
        : undefined;

    // Always pass configuredProductId so the DB query is scoped to this product only.
    const items = await listExceptions({ productId: configuredProductId, status, eventKind });
    res.json({ items });
  } catch (e) {
    logger.error({ err: e }, "list operational-exceptions failed");
    res.status(500).json({ error: "internal_error" });
  }
});

// ---------------------------------------------------------------------------
// GET /operational-exceptions/:id
// Get a single exception by ID.
// ---------------------------------------------------------------------------
router.get("/operational-exceptions/:id", async (req, res) => {
  try {
    const exc = await getException(req.params.id as string);
    if (!exc) {
      res.status(404).json({ error: "exception_not_found" });
      return;
    }
    if (!assertProductAccess(exc.productId, res)) return;
    res.json(exc);
  } catch (e) {
    logger.error({ err: e }, "get operational-exception failed");
    res.status(500).json({ error: "internal_error" });
  }
});

// ---------------------------------------------------------------------------
// POST /operational-exceptions/:id/resolve
// Resolve an exception. Admin only.
// ---------------------------------------------------------------------------
router.post(
  "/operational-exceptions/:id/resolve",
  requireRole("admin"),
  async (req, res) => {
    try {
      const body = parseBody(res, resolveSchema, req.body);
      if (!body) return;

      const exc = await getException(req.params.id as string);
      if (!exc) {
        res.status(404).json({ error: "exception_not_found" });
        return;
      }
      if (!assertProductAccess(exc.productId, res)) return;

      // Build the EventInputDto needed for roll_forward to recreate the event.
      const eventInput =
        body.action === "roll_forward_next_open"
          ? {
              productId: exc.productId,
              kind: exc.eventKind,
              source: "exception_resolution",
              externalEventId: exc.externalEventId,
              fxPartnerUserId: exc.fxPartnerUserId,
              brlAmount: exc.amountBrl ?? null,
              units: exc.units ?? null,
              receivedAtUtc: exc.receivedAtUtc.toISOString(),
              rawPayload: exc.payloadSnapshot ?? null,
            }
          : undefined;

      const op = req.operator!;
      const updated = await resolveException({
        exceptionId: exc.id,
        action: body.action as ExceptionAction,
        effectiveCotizationDate: body.effectiveCotizationDate,
        reason: body.reason,
        operatorId: op.id,
        operatorEmail: op.email,
        eventInput,
      });

      res.json(updated);
    } catch (e) {
      if (e instanceof OperationalExceptionError) {
        res.status(e.httpStatus).json({ error: e.code, message: e.message });
        return;
      }
      logger.error({ err: e, id: req.params.id }, "resolve operational-exception failed");
      res.status(500).json({ error: "internal_error" });
    }
  },
);

export { checkCotizationClosed, createOrReturnException };
export default router;
