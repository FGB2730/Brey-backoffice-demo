// Phase 4 — Read endpoints + transitions for Liquidity Planning,
// Redemption Payables, and Manual FX Partner payouts.
import { Router, type IRouter, type Response } from "express";
import {
  listLiquidityPlans,
  getLiquidityPlan,
  refreshAllOpenPlans,
  refreshLiquidityPlan,
  allocateBridge,
  releaseBridge,
  linkSaleTrade,
  LiquidityPlanningError,
} from "../services/liquidity-planning";
import {
  listPayables,
  listPayouts,
  getPayoutDetail,
  transitionPayout,
  getLiquidityBanner,
  adjustPayableAmount,
  PayoutTransitionError,
  PayableAmountAdjustmentError,
  type PayoutStatus,
} from "../services/redemption-payouts";
import {
  db,
  auditEvents,
  liquidityPlans,
  liquidityBridgeAllocations,
  fxPartnerPayouts,
  redemptionPayables,
  redemptionRequests,
  fxPartnerEvents,
} from "@workspace/db";
import { and, eq, desc, inArray } from "drizzle-orm";
import { fxPartnerClaimPay, FxPartnerClaimPayError } from "../services/fxPartnerClaimPay";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import {
  parseBody,
  payoutTransitionSchema,
  payableAmountAdjustmentSchema,
} from "../lib/validation";

const router: IRouter = Router();

const csv = (res: Response, filename: string, header: string[], rows: string[][]): void => {
  const esc = (v: string): string => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body =
    header.join(",") + "\n" +
    rows.map((r) => r.map(esc).join(",")).join("\n") +
    (rows.length ? "\n" : "");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(body);
};

const requireProductId = (req: { query: Record<string, unknown> }): string | null => {
  const pid = req.query.productId;
  return typeof pid === "string" && pid.length ? pid : null;
};

const handleError = (res: Response, err: unknown): void => {
  if (
    err instanceof LiquidityPlanningError ||
    err instanceof PayoutTransitionError ||
    err instanceof PayableAmountAdjustmentError
  ) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message });
    return;
  }
  throw err;
};

// ---------- LIQUIDITY PLANS ------------------------------------------------
router.get("/liquidity-plans", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  // Read-only: no side-effects on GET. Plans are auto-refreshed on closing
  // hooks and via explicit admin POST /liquidity-plans/:id/refresh.
  const plans = await listLiquidityPlans(productId);
  if (req.query.format === "csv") {
    csv(
      res,
      `liquidity-plans-${productId}.csv`,
      [
        "request_date",
        "cotization_date",
        "expected_payment_date",
        "fx_partner_user",
        "units_blocked",
        "latest_cota",
        "estimated_brl",
        "final_brl",
        "free_cash",
        "bridge",
        "net_need",
        "lfts11_price",
        "suggested_qty",
        "status",
      ],
      plans.map((p) => [
        p.requestBusinessDate,
        p.cotizationBusinessDate,
        p.expectedPaymentBusinessDate,
        p.fxPartnerUserId,
        p.unitsBlocked,
        p.latestOfficialCota ?? "",
        p.estimatedBrlAmount ?? "",
        p.finalBrlAmount ?? "",
        p.freeOperationalCashSnapshot,
        p.pendingInvestmentCashAllocatedAsBridge,
        p.estimatedNetCashNeed,
        p.latestLfts11Price ?? "",
        String(p.suggestedLfts11Qty),
        p.status,
      ]),
    );
    return;
  }
  res.json({ items: plans });
});

router.get("/liquidity-plans/:id", async (req, res) => {
  const out = await getLiquidityPlan(req.params.id);
  if (!out) {
    res.status(404).json({ error: "plan_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(out.plan.productId, res)) return;
  res.json(out);
});

router.post("/liquidity-plans/refresh", requireRole("admin"), async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  try {
    const count = await refreshAllOpenPlans(productId, req.operator!.email);
    res.json({ ok: true, refreshed: count });
  } catch (e) {
    handleError(res, e);
  }
});

router.post("/liquidity-plans/:id/refresh", requireRole("admin"), async (req, res) => {
  try {
    const detail = await getLiquidityPlan(req.params.id as string);
    if (!detail) {
      res.status(404).json({ error: "plan_not_found", message: "not found" });
      return;
    }
    if (!assertProductAccess(detail.plan.productId, res)) return;
    const plan = await refreshLiquidityPlan(
      detail.plan.productId,
      detail.plan.redemptionRequestId,
      req.operator!.email,
    );
    res.json({ plan });
  } catch (e) {
    handleError(res, e);
  }
});

router.post("/liquidity-plans/:id/bridge-allocate", requireRole("admin"), async (req, res) => {
  const operator = req.operator!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const investmentRequestId =
    typeof body.investmentRequestId === "string" ? body.investmentRequestId : null;
  const amountBrl = typeof body.amountBrl === "string" ? body.amountBrl : null;
  const clientSubmissionId =
    typeof body.clientSubmissionId === "string" ? body.clientSubmissionId : null;
  const reason = typeof body.reason === "string" ? body.reason : undefined;
  if (!investmentRequestId || !amountBrl || !clientSubmissionId) {
    res
      .status(400)
      .json({ error: "missing_required_field", message: "investmentRequestId/amountBrl/clientSubmissionId" });
    return;
  }
  const planRecord = await getLiquidityPlan(req.params.id as string);
  if (!planRecord) {
    res.status(404).json({ error: "plan_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(planRecord.plan.productId, res)) return;
  try {
    const out = await allocateBridge({
      planId: req.params.id as string,
      investmentRequestId,
      amountBrl,
      reason,
      clientSubmissionId,
      operatorRole: operator.role,
      operatorActor: operator.email,
    });
    res.status(out.duplicate ? 200 : 201).json({ ok: true, ...out });
  } catch (e) {
    handleError(res, e);
  }
});

router.post("/liquidity-bridge-allocations/:id/release", requireRole("admin"), async (req, res) => {
  const operator = req.operator!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const reason = typeof body.reason === "string" ? body.reason : undefined;
  const clientSubmissionId =
    typeof body.clientSubmissionId === "string" ? body.clientSubmissionId : null;
  if (!clientSubmissionId) {
    res
      .status(400)
      .json({ error: "missing_required_field", message: "clientSubmissionId" });
    return;
  }
  const [alloc] = await db
    .select({ productId: liquidityBridgeAllocations.productId })
    .from(liquidityBridgeAllocations)
    .where(eq(liquidityBridgeAllocations.id, req.params.id as string))
    .limit(1);
  if (!alloc) {
    res.status(404).json({ error: "allocation_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(alloc.productId, res)) return;
  try {
    const out = await releaseBridge({
      allocationId: req.params.id as string,
      clientSubmissionId,
      reason,
      operatorRole: operator.role,
      operatorActor: operator.email,
    });
    res.status(out.duplicate ? 200 : 201).json({ ok: true, ...out });
  } catch (e) {
    handleError(res, e);
  }
});

router.post("/liquidity-plans/:id/link-trade", requireRole("admin"), async (req, res) => {
  const operator = req.operator!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const tradeId = typeof body.tradeId === "string" ? body.tradeId : null;
  if (!tradeId) {
    res.status(400).json({ error: "missing_required_field", message: "tradeId" });
    return;
  }
  const planRecord = await getLiquidityPlan(req.params.id as string);
  if (!planRecord) {
    res.status(404).json({ error: "plan_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(planRecord.plan.productId, res)) return;
  try {
    const plan = await linkSaleTrade({
      planId: req.params.id as string,
      tradeId,
      operatorRole: operator.role,
      operatorActor: operator.email,
    });
    res.json({ ok: true, plan });
  } catch (e) {
    handleError(res, e);
  }
});

// ---------- REDEMPTION PAYABLES -------------------------------------------
router.get("/redemption-payables", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const status =
    typeof req.query.status === "string" && req.query.status.length
      ? (req.query.status as string)
      : undefined;
  const items = await listPayables(productId, status);
  if (req.query.format === "csv") {
    csv(
      res,
      `redemption-payables-${productId}.csv`,
      [
        "created_at_business_date",
        "fx_partner_user",
        "brl_amount",
        "status",
        "payout_status",
        "redemption_request_id",
      ],
      items.map((p) => [
        p.createdAtBusinessDate,
        p.fxPartnerUserId,
        p.brlAmount,
        p.status,
        p.payoutStatus ?? "",
        p.redemptionRequestId,
      ]),
    );
    return;
  }
  res.json({ items });
});

router.post(
  "/redemption-payables/:id/adjust-amount",
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const input = parseBody(res, payableAmountAdjustmentSchema, req.body);
    if (!input) return;
    const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const payableId = typeof raw === "string" ? raw : "";
    try {
      const result = await adjustPayableAmount({
        payableId,
        newAmountBrl: input.newAmountBrl,
        reason: input.reason,
        operatorActor: req.operator!.email,
      });
      res.json({ ok: true, ...result });
    } catch (e) {
      handleError(res, e);
    }
  },
);

// ---------- FX PARTNER PAYOUTS --------------------------------------------
router.get("/fx-partner-payouts/liquidity-banner", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const banner = await getLiquidityBanner(productId);
  res.json(banner);
});

router.get("/fx-partner-payouts", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const status =
    typeof req.query.status === "string" && req.query.status.length
      ? (req.query.status as string)
      : undefined;
  const items = await listPayouts(productId, status);
  if (req.query.format === "csv") {
    csv(
      res,
      `fx-partner-payouts-${productId}.csv`,
      [
        "fx_partner_user",
        "brl_amount",
        "status",
        "expected_payment_date",
        "actual_paid_date",
        "external_ref",
        "cash_account",
        "failed_reason",
        "cancelled_reason",
      ],
      items.map((p) => [
        p.fxPartnerUserId,
        p.brlAmount,
        p.status,
        p.expectedPaymentBusinessDate,
        p.actualPaidBusinessDate ?? "",
        p.externalRef ?? "",
        p.cashAccountId ?? "",
        p.failedReason ?? "",
        p.cancelledReason ?? "",
      ]),
    );
    return;
  }
  res.json({ items });
});

router.get("/fx-partner-payouts/:id", async (req, res) => {
  const [payoutRow] = await db
    .select({ productId: fxPartnerPayouts.productId })
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.id, req.params.id as string))
    .limit(1);
  if (!payoutRow) {
    res.status(404).json({ error: "payout_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(payoutRow.productId, res)) return;
  const detail = await getPayoutDetail(req.params.id);
  if (!detail) {
    res.status(404).json({ error: "payout_not_found", message: "not found" });
    return;
  }
  // Pull audit trail for the Timeline.
  const audits = await db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, "redemption_payout"),
        eq(auditEvents.entityId, req.params.id),
      ),
    )
    .orderBy(desc(auditEvents.createdAt));
  res.json({ ...detail, auditEvents: audits });
});

// Slice 4 — Fetch the PIX for a cotized redemption from FX Partner (or a simulated
// PIX when FX_PARTNER_PAYOUT_MODE=off). Admin-only. This route ONLY fetches and
// returns PIX data — it performs no payout transition and can never advance
// the payout to paid. The FX Partner call originates exclusively here (never from
// the closing engine, batch jobs, or cron).
router.post("/fx-partner-payouts/:id/claim-pix", requireRole("admin"), async (req, res) => {
  const [payout] = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.id, req.params.id as string))
    .limit(1);
  if (!payout) {
    res.status(404).json({ error: "payout_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(payout.productId, res)) return;
  // Terminal / already-paid payouts don't need a PIX.
  if (!["ready_to_send", "sent_to_fx_partner", "processing", "failed"].includes(payout.status)) {
    res.status(409).json({
      error: "payout_not_payable",
      message: `payout está em '${payout.status}' — PIX não é aplicável`,
    });
    return;
  }
  // Validate the redemption is cotized and has a payable, and resolve the
  // FX Partner transaction_id (fx_partner_events.external_event_id).
  const [link] = await db
    .select({
      payableStatus: redemptionPayables.status,
      amountBrl: redemptionPayables.brlAmount,
      rrStatus: redemptionRequests.status,
      transactionId: fxPartnerEvents.externalEventId,
    })
    .from(redemptionPayables)
    .innerJoin(
      redemptionRequests,
      eq(redemptionRequests.id, redemptionPayables.redemptionRequestId),
    )
    .innerJoin(fxPartnerEvents, eq(fxPartnerEvents.id, redemptionRequests.eventId))
    .where(eq(redemptionPayables.id, payout.redemptionPayableId))
    .limit(1);
  if (!link) {
    res.status(409).json({
      error: "payable_not_found",
      message: "payable do resgate não encontrado",
    });
    return;
  }
  // Payable must still be awaiting payment — never issue a PIX for a payable
  // that is already paid/reconciled/cancelled.
  if (!["open", "payment_in_progress"].includes(link.payableStatus)) {
    res.status(409).json({
      error: "payable_not_payable",
      message: `payable está em '${link.payableStatus}' — PIX não é aplicável`,
    });
    return;
  }
  if (!link.rrStatus || !["cotized", "payable_created", "paid", "reconciled"].includes(link.rrStatus)) {
    res.status(409).json({
      error: "redemption_not_cotized",
      message: `resgate está em '${link.rrStatus}' — precisa estar cotizado`,
    });
    return;
  }
  try {
    const pix = await fxPartnerClaimPay(link.transactionId, link.amountBrl);
    // Audit the fetch (no PIX code / PII in the audit row).
    await db.insert(auditEvents).values({
      actor: req.operator!.email,
      entityType: "redemption_payout",
      entityId: payout.id,
      action: "redemption_payout.claim_pix_fetched",
      before: null,
      after: { mode: pix.mode, simulated: pix.simulated },
      reason: null,
    });
    res.json({
      ok: true,
      payoutId: payout.id,
      transactionId: link.transactionId,
      pix,
      validitySeconds: 300,
    });
  } catch (e) {
    if (e instanceof FxPartnerClaimPayError) {
      res.status(e.httpStatus).json({ error: e.code, message: e.message });
      return;
    }
    throw e;
  }
});

router.post("/fx-partner-payouts/:id/transition", requireRole("admin"), async (req, res) => {
  const input = parseBody(res, payoutTransitionSchema, req.body);
  if (!input) return;
  const [payoutRow] = await db
    .select({ productId: fxPartnerPayouts.productId })
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.id, req.params.id as string))
    .limit(1);
  if (!payoutRow) {
    res.status(404).json({ error: "payout_not_found", message: "not found" });
    return;
  }
  if (!assertProductAccess(payoutRow.productId, res)) return;
  const operator = req.operator!;
  try {
    const result = await transitionPayout({
      payoutId: req.params.id as string,
      toStatus: input.toStatus as PayoutStatus,
      clientSubmissionId: input.clientSubmissionId,
      operatorRole: operator.role,
      operatorActor: operator.email,
      externalRef: input.externalRef,
      paidAmountBrl: input.paidAmountBrl,
      cashAccountId: input.cashAccountId,
      bankRef: input.bankRef,
      acknowledgedCashShortfall: input.acknowledgedCashShortfall === true,
      forceAmountOverride: input.forceAmountOverride === true,
      reconciliationReference: input.reconciliationReference,
      forceReconcile: input.forceReconcile === true,
      justification: input.justification,
      failedReason: input.failedReason,
      cancelledReason: input.cancelledReason,
      expectedPaymentBusinessDate: input.expectedPaymentBusinessDate,
      note: input.note,
    });
    res.status(result.duplicate ? 200 : 201).json({ ok: true, ...result });
  } catch (e) {
    handleError(res, e);
  }
});

export default router;
