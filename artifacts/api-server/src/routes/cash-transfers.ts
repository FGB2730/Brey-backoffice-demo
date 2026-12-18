import { Router, type IRouter } from "express";
import { registerCashTransfer, CashTransferValidationError } from "../services/cash-transfers";
import { db, investmentRequests, fxPartnerEvents } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import { parseBody, cashTransferSchema } from "../lib/validation";

const router: IRouter = Router();

// GET /pending-investments?productId=
// Returns investment requests with status=pending_cotization for the given product.
// Used by the trade form to populate the "funded by pending investment" dropdown.
router.get("/pending-investments", async (req, res) => {
  const { productId } = req.query as { productId?: string };
  if (!productId) {
    res.status(400).json({ error: "productId required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  try {
    const rows = await db
      .select({
        id: investmentRequests.id,
        fxPartnerUserId: investmentRequests.fxPartnerUserId,
        brlAmount: investmentRequests.brlAmount,
        requestBusinessDate: investmentRequests.requestBusinessDate,
        cotizationBusinessDate: investmentRequests.cotizationBusinessDate,
        externalEventId: fxPartnerEvents.externalEventId,
      })
      .from(investmentRequests)
      .innerJoin(fxPartnerEvents, eq(fxPartnerEvents.id, investmentRequests.eventId))
      .where(
        and(
          eq(investmentRequests.productId, productId),
          eq(investmentRequests.status, "pending_cotization"),
        ),
      )
      .orderBy(investmentRequests.requestBusinessDate);
    res.json({ items: rows });
  } catch (e) {
    res.status(500).json({ error: "internal_error", message: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/cash-transfers", requireRole("operator", "admin"), async (req, res) => {
  try {
    const input = parseBody(res, cashTransferSchema, req.body);
    if (!input) return;
    if (!assertProductAccess(input.productId, res)) return;

    const result = await registerCashTransfer({
      productId: input.productId,
      fromAccountId: input.fromAccountId,
      toAccountId: input.toAccountId,
      amount: input.amount,
      businessDate: input.businessDate,
      description: input.description ?? null,
    });

    res.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof CashTransferValidationError) {
      const status = e.code === "date_already_closed" || e.code === "insufficient_balance" ? 422 : 400;
      res.status(status).json({ error: e.code, message: e.message });
      return;
    }
    const msg = e instanceof Error ? e.message : String(e);
    res.status(500).json({ error: "internal_error", message: msg });
  }
});

export default router;
