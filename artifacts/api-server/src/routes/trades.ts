import { Router, type IRouter } from "express";
import { registerTrade, TradeValidationError, TradeProductAccessError } from "../services/trades";
import { editTradeCosts, TradeEditError } from "../services/trade-editing";
import { logger } from "../lib/logger";
import { collectErrorChain } from "../lib/errors";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import { parseBody, tradeSchema, tradeCostEditSchema } from "../lib/validation";

const router: IRouter = Router();

router.post("/trades", requireRole("operator", "admin"), async (req, res) => {
  try {
    const input = parseBody(res, tradeSchema, req.body);
    if (!input) return;
    if (!assertProductAccess(input.productId, res)) return;
    const t = await registerTrade(input);
    res.status(201).json({
      id: t.id,
      ticker: input.ticker,
      side: t.side,
      quantity: t.quantity,
      grossPrice: t.grossPrice,
      brokerage: t.brokerage,
      b3Fees: t.b3Fees,
      emoluments: t.emoluments,
      taxes: t.taxes,
      depositoryFees: t.depositoryFees,
      irrf: t.irrf,
      tradeBusinessDate: t.tradeBusinessDate,
      brokerageNoteRef: t.brokerageNoteRef,
      fundedByPendingInvestmentId: t.fundedByPendingInvestmentId,
    });
  } catch (e) {
    if (e instanceof TradeProductAccessError) {
      res.status(403).json({ error: "product_access_denied" });
      return;
    }
    if (e instanceof TradeValidationError) {
      res.status(400).json({ error: e.code, message: e.message });
      return;
    }
    logger.error(
      {
        err: e,
        productId: (req.body as { productId?: unknown })?.productId,
        ticker: (req.body as { ticker?: unknown })?.ticker,
        side: (req.body as { side?: unknown })?.side,
        tradeBusinessDate: (req.body as { tradeBusinessDate?: unknown })?.tradeBusinessDate,
      },
      "trade registration failed",
    );
    // Walk the error cause chain so we see BOTH drizzle's wrapper message
    // ("Failed query: insert into trades…") AND the underlying pg error
    // ("violates foreign key constraint trades_product_id_products_id_fk").
    // Without this, the FK detection silently misses and the operator sees
    // a generic 500 instead of an actionable "product not found" message.
    const fullMsg = collectErrorChain(e);
    // Map well-known engine errors to actionable codes so the operator
    // gets a Portuguese, specific message instead of a generic 500.
    if (/Business calendar missing entry for date/i.test(fullMsg)) {
      res.status(400).json({ error: "missing_business_day" });
      return;
    }
    if (/foreign key/i.test(fullMsg) && /product_id|products_id_fk/i.test(fullMsg)) {
      res.status(400).json({ error: "product_not_found" });
      return;
    }
    if (/foreign key/i.test(fullMsg) && /asset_id|assets_id_fk/i.test(fullMsg)) {
      res.status(400).json({ error: "asset_not_found" });
      return;
    }
    // Never surface raw msg on 500 — keep details in logs only.
    res.status(500).json({
      error: "internal_error",
      message: "Erro interno ao registrar a operação. Verifique os logs.",
    });
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/trades/:id — admin-only edit of a trade's cost legs.
// Strict body (see tradeCostEditSchema). All effects are applied atomically in
// a single transaction inside editTradeCosts.
// ---------------------------------------------------------------------------
router.patch("/trades/:id", requireRole("admin"), async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = typeof raw === "string" ? raw : "";
  const input = parseBody(res, tradeCostEditSchema, req.body);
  if (!input) return;
  const actor = req.operator?.email ?? "admin";
  try {
    const result = await editTradeCosts(id, input, actor);
    const t = result.trade;
    res.status(200).json({
      trade: {
        id: t.id,
        side: t.side,
        quantity: t.quantity,
        grossPrice: t.grossPrice,
        brokerage: t.brokerage,
        b3Fees: t.b3Fees,
        emoluments: t.emoluments,
        taxes: t.taxes,
        depositoryFees: t.depositoryFees,
        irrf: t.irrf,
        tradeBusinessDate: t.tradeBusinessDate,
        brokerageNoteRef: t.brokerageNoteRef,
      },
      adjustment: result.adjustment,
    });
  } catch (e) {
    if (e instanceof TradeEditError) {
      res.status(e.status).json({ error: e.code, message: e.message });
      return;
    }
    req.log.error({ err: e, tradeId: id }, "trade cost edit failed");
    res.status(500).json({
      error: "internal_error",
      message: "Erro interno ao editar a operação. Verifique os logs.",
    });
  }
});

export default router;
