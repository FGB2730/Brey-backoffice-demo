// Read-only list endpoints for the Operator UI (Phase 2).
// Pure SELECTs. No business logic, no math. The UI renders raw persisted
// values; this file only joins/filters/serializes.
//
// Also exposes the pre-cotization cancellation operations that reverse or
// release their financial side-effects while preserving the audit trail.

import { Router, type IRouter } from "express";
import {
  db,
  products,
  fxPartnerEvents,
  fxPartnerUsers,
  investmentRequests,
  redemptionRequests,
  assets,
  assetPrices,
  trades,
  cashAccounts,
  assetPositions,
  businessCalendar,
  auditEvents,
} from "@workspace/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { assertProductAccess, getConfiguredProductId } from "../middlewares/product-guard";
import { releaseBridgesForCancelledRedemption } from "../services/liquidity-planning";
import { lockProduct } from "../services/locks";
import {
  computeEditability,
  computePendingBrokerCashAdjustment,
} from "../services/trade-editing";
import { requireRole } from "../middlewares/auth";
import {
  cancelInvestmentRequest,
  InvestmentCancellationError,
} from "../services/investment-cancellation";

const router: IRouter = Router();

const requireProductId = (req: { query: Record<string, unknown> }): string | null => {
  const pid = req.query.productId;
  return typeof pid === "string" && pid.length ? pid : null;
};

// ---------- FX Partner events list ----------
router.get("/events", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select({
      e: fxPartnerEvents,
      userName: fxPartnerUsers.name,
      userDocument: fxPartnerUsers.document,
    })
    .from(fxPartnerEvents)
    .leftJoin(
      fxPartnerUsers,
      and(
        eq(fxPartnerUsers.productId, fxPartnerEvents.productId),
        eq(fxPartnerUsers.fxPartnerUserId, fxPartnerEvents.fxPartnerUserId),
      ),
    )
    .where(eq(fxPartnerEvents.productId, productId))
    .orderBy(desc(fxPartnerEvents.receivedAtUtc));
  res.json({
    items: rows.map(({ e, userName, userDocument }) => {
      const payload = e.rawPayload as Record<string, unknown> | null;
      const nameFromPayload = typeof payload?.investorName === "string" ? payload.investorName : null;
      return {
        id: e.id,
        productId: e.productId,
        kind: e.kind,
        source: e.source,
        externalEventId: e.externalEventId,
        transactionId: e.transactionId,
        fxPartnerUserId: e.fxPartnerUserId,
        userName: userName ?? nameFromPayload ?? null,
        userDocument: userDocument ?? null,
        brlAmount: e.brlAmount,
        units: e.units,
        receivedAtUtc: e.receivedAtUtc.toISOString(),
        requestBusinessDate: e.requestBusinessDate,
        cotizationBusinessDate: e.cotizationBusinessDate,
        paymentBusinessDate: e.paymentBusinessDate,
        rawPayload: e.rawPayload,
        createdAt: e.createdAt.toISOString(),
      };
    }),
  });
});

// ---------- Investment requests list ----------
router.get("/investment-requests", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select({
      r: investmentRequests,
      userName: fxPartnerUsers.name,
      userDocument: fxPartnerUsers.document,
    })
    .from(investmentRequests)
    .leftJoin(
      fxPartnerUsers,
      and(
        eq(fxPartnerUsers.productId, investmentRequests.productId),
        eq(fxPartnerUsers.fxPartnerUserId, investmentRequests.fxPartnerUserId),
      ),
    )
    .where(eq(investmentRequests.productId, productId))
    .orderBy(desc(investmentRequests.cotizationBusinessDate));
  res.json({
    items: rows.map(({ r, userName, userDocument }) => ({
      id: r.id,
      eventId: r.eventId,
      fxPartnerUserId: r.fxPartnerUserId,
      userName: userName ?? null,
      userDocument: userDocument ?? null,
      brlAmount: r.brlAmount,
      requestBusinessDate: r.requestBusinessDate,
      cotizationBusinessDate: r.cotizationBusinessDate,
      status: r.status,
      cotizedAt: r.cotizedAt?.toISOString() ?? null,
      cotaUsed: r.cotaUsed,
      unitsIssued: r.unitsIssued,
    })),
  });
});

// ---------- Redemption requests list ----------
router.get("/redemption-requests", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select({
      r: redemptionRequests,
      userName: fxPartnerUsers.name,
      userDocument: fxPartnerUsers.document,
    })
    .from(redemptionRequests)
    .leftJoin(
      fxPartnerUsers,
      and(
        eq(fxPartnerUsers.productId, redemptionRequests.productId),
        eq(fxPartnerUsers.fxPartnerUserId, redemptionRequests.fxPartnerUserId),
      ),
    )
    .where(eq(redemptionRequests.productId, productId))
    .orderBy(desc(redemptionRequests.cotizationBusinessDate));
  res.json({
    items: rows.map(({ r, userName, userDocument }) => ({
      id: r.id,
      eventId: r.eventId,
      fxPartnerUserId: r.fxPartnerUserId,
      userName: userName ?? null,
      userDocument: userDocument ?? null,
      unitsRequested: r.unitsRequested,
      requestBusinessDate: r.requestBusinessDate,
      cotizationBusinessDate: r.cotizationBusinessDate,
      paymentBusinessDate: r.paymentBusinessDate,
      status: r.status,
      cotizedAt: r.cotizedAt?.toISOString() ?? null,
      cotaUsed: r.cotaUsed,
      brlAmountDue: r.brlAmountDue,
    })),
  });
});

// ---------- Cancel/reject an investment (pre-cotization only) ----------
// Requires productId in the body so a leaked investment UUID cannot be used
// to mutate another product.
router.post("/investment-requests/:id/cancel", requireRole("operator", "admin"), async (req, res) => {
  const id = req.params.id as string;
  const productId = typeof req.body?.productId === "string" ? req.body.productId : null;
  if (!productId) {
    res.status(400).json({ error: "productId required in body" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;

  const actor = req.operator?.email ?? "operator-ui";
  const reason =
    typeof req.body?.reason === "string" ? req.body.reason : null;

  try {
    const result = await db.transaction((tx) =>
      cancelInvestmentRequest(tx, {
        investmentRequestId: id,
        productId,
        actor,
        reason,
      }),
    );
    res.json({ ok: true, id: result.id, status: result.status });
  } catch (error) {
    if (error instanceof InvestmentCancellationError) {
      if (error.code === "investment_not_found") {
        res.status(404).json({ error: error.code });
        return;
      }
      res.status(409).json({
        error: error.code,
        message: error.message,
        currentStatus: error.currentStatus,
      });
      return;
    }
    throw error;
  }
});

// ---------- Cancel a redemption (pre-cotization only) ----------
// Requires productId in the body so cross-product cancellation is impossible
// even if a redemption uuid is leaked.
router.post("/redemption-requests/:id/cancel", requireRole("operator", "admin"), async (req, res) => {
  const id = req.params.id as string;
  const productId = typeof req.body?.productId === "string" ? req.body.productId : null;
  if (!productId) {
    res.status(400).json({ error: "productId required in body" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const [current] = await db
    .select()
    .from(redemptionRequests)
    .where(and(eq(redemptionRequests.id, id), eq(redemptionRequests.productId, productId)))
    .limit(1);
  if (!current) {
    res.status(404).json({ error: "redemption_not_found" });
    return;
  }
  if (current.status !== "received" && current.status !== "blocked") {
    res.status(409).json({
      error: "cannot_cancel",
      message: "redemption already past cotization",
      currentStatus: current.status,
    });
    return;
  }
  const actor = req.operator?.email ?? "operator-ui";
  const reason =
    typeof req.body?.reason === "string" ? req.body.reason : null;
  await db.transaction(async (tx) => {
    // Serialize against allocateBridge / refresh / planning mutations on
    // the same product so a concurrent bridge cannot land between our
    // status flip and the bridge release.
    await lockProduct(tx, productId);
    const [updated] = await tx
      .update(redemptionRequests)
      .set({ status: "cancelled" })
      .where(and(eq(redemptionRequests.id, id), eq(redemptionRequests.productId, productId)))
      .returning();
    await tx.insert(auditEvents).values({
      actor,
      entityType: "redemption_request",
      entityId: id,
      action: "redemption_request.cancelled",
      before: current,
      after: updated ?? null,
      reason,
    });
    // Release any still-active bridge allocations so they stop counting
    // against aportePendenteDisponivel in cash-decomposition. The plan row
    // itself is intentionally NOT deleted — read-time filtering hides it
    // from the UI while preserving history (per the "do not delete
    // historical data" constraint).
    await releaseBridgesForCancelledRedemption(tx, id, actor);
  });
  res.json({ ok: true, id, status: "cancelled" });
});

// ---------- Asset prices list (LFTS11 etc.) ----------
//
// Prices are recorded per (asset, businessDate) and the asset itself (e.g. a
// B3 ticker like LFTS11) is global, not product-scoped. To give the operator
// a product-consistent list we scope by the assets that are "relevant" to the
// selected product: any asset that has either a position OR a trade recorded
// under this product. While the product has no positions/trades yet we fall
// back to returning every recorded price so that newly-registered prices are
// immediately visible (the original blocker was prices not appearing at all
// because the inner join on assetPositions hid them).
router.get("/prices", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const relevantAssetRows = await db.execute<{ asset_id: string }>(sql`
    select distinct asset_id from (
      select asset_id from asset_positions where product_id = ${productId}
      union
      select asset_id from trades where product_id = ${productId}
    ) t
  `);
  const relevantAssetIds = new Set(
    (relevantAssetRows.rows ?? []).map((r) => r.asset_id),
  );
  const rows = await db
    .select({
      id: assetPrices.id,
      assetId: assetPrices.assetId,
      ticker: assets.ticker,
      businessDate: assetPrices.businessDate,
      closePrice: assetPrices.closePrice,
      source: assetPrices.source,
      createdAt: assetPrices.createdAt,
    })
    .from(assetPrices)
    .innerJoin(assets, eq(assetPrices.assetId, assets.id))
    .orderBy(desc(assetPrices.businessDate));
  const scoped = relevantAssetIds.size > 0
    ? rows.filter((r) => relevantAssetIds.has(r.assetId))
    : rows;
  const items = scoped.map((r) => ({
    id: r.id,
    ticker: r.ticker,
    businessDate: r.businessDate,
    closePrice: r.closePrice,
    source: r.source,
    createdAt: r.createdAt.toISOString(),
  }));
  res.json({ items });
});

// ---------- Trades list ----------
router.get("/trades", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select({
      id: trades.id,
      assetId: trades.assetId,
      productId: trades.productId,
      ticker: assets.ticker,
      side: trades.side,
      quantity: trades.quantity,
      grossPrice: trades.grossPrice,
      brokerage: trades.brokerage,
      b3Fees: trades.b3Fees,
      emoluments: trades.emoluments,
      taxes: trades.taxes,
      depositoryFees: trades.depositoryFees,
      irrf: trades.irrf,
      tradeBusinessDate: trades.tradeBusinessDate,
      brokerageNoteRef: trades.brokerageNoteRef,
      // Fetched only to evaluate the "funded by pending investment" guard.
      // Never serialized in the response.
      fundedByPendingInvestmentId: trades.fundedByPendingInvestmentId,
    })
    .from(trades)
    .innerJoin(assets, eq(trades.assetId, assets.id))
    .where(eq(trades.productId, productId))
    .orderBy(desc(trades.tradeBusinessDate));

  // Enrich each row with canEdit / editBlockedReason (guards b–d), using the
  // same predicates and messages as the mutating PATCH path.
  const items = await Promise.all(
    rows.map(async (r) => {
      const [{ canEdit, editBlockedReason }, pendingBrokerCashAdjustment] =
        await Promise.all([
          computeEditability(db, {
            id: r.id,
            productId: r.productId,
            assetId: r.assetId,
            tradeBusinessDate: r.tradeBusinessDate,
            fundedByPendingInvestmentId: r.fundedByPendingInvestmentId,
          }),
          computePendingBrokerCashAdjustment(db, r),
        ]);
      return {
        id: r.id,
        ticker: r.ticker,
        side: r.side,
        quantity: r.quantity,
        grossPrice: r.grossPrice,
        brokerage: r.brokerage,
        b3Fees: r.b3Fees,
        emoluments: r.emoluments,
        taxes: r.taxes,
        depositoryFees: r.depositoryFees,
        irrf: r.irrf,
        tradeBusinessDate: r.tradeBusinessDate,
        brokerageNoteRef: r.brokerageNoteRef,
        canEdit,
        editBlockedReason,
        pendingBrokerCashAdjustment,
      };
    }),
  );
  res.json({ items });
});

// ---------- Portfolio snapshot (cash + assets w/ latest price) ----------
// Convenience endpoint for the Carteira page; aggregates current cash accounts
// and current asset_positions and joins each asset's most recent price. Pure
// persisted reads — no math.
router.get("/portfolio", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const cashRows = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, productId))
    .orderBy(cashAccounts.name);
  const posRows = await db
    .select({
      assetId: assetPositions.assetId,
      ticker: assets.ticker,
      quantity: assetPositions.quantity,
      avgCost: assetPositions.avgCost,
      updatedAt: assetPositions.updatedAt,
    })
    .from(assetPositions)
    .innerJoin(assets, eq(assetPositions.assetId, assets.id))
    .where(eq(assetPositions.productId, productId));
  const positions = await Promise.all(
    posRows.map(async (p) => {
      const [latest] = await db
        .select()
        .from(assetPrices)
        .where(eq(assetPrices.assetId, p.assetId))
        .orderBy(desc(assetPrices.businessDate))
        .limit(1);
      return {
        ticker: p.ticker,
        quantity: p.quantity,
        avgCost: p.avgCost,
        updatedAt: p.updatedAt.toISOString(),
        latestPrice: latest?.closePrice ?? null,
        latestPriceDate: latest?.businessDate ?? null,
      };
    }),
  );
  res.json({
    cashAccounts: cashRows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      currentBalance: c.currentBalance,
    })),
    assetPositions: positions,
  });
});

// ---------- Product detail (full schema fields including decimals) ----------
router.get("/products/:id", async (req, res) => {
  if (!assertProductAccess(req.params.id as string, res)) return;
  const [p] = await db
    .select()
    .from(products)
    .where(eq(products.id, req.params.id as string))
    .limit(1);
  if (!p) {
    res.status(404).json({ error: "product_not_found" });
    return;
  }
  res.json({
    id: p.id,
    externalId: p.externalId,
    name: p.name,
    feeRateAnnual: p.feeRateAnnual,
    feeBasisDays: p.feeBasisDays,
    decimalsCota: p.decimalsCota,
    decimalsUnits: p.decimalsUnits,
    activeFrom: p.activeFrom,
  });
});

// ---------- Business calendar (no product scope — global calendar) ----------
// Adds notes + a window-by-range so the calendar page can render months.
router.get("/calendar", async (req, res) => {
  const from = typeof req.query.from === "string" ? req.query.from : null;
  const to = typeof req.query.to === "string" ? req.query.to : null;
  if (!from || !to) {
    res.status(400).json({ error: "from and to query parameters required (YYYY-MM-DD)" });
    return;
  }
  const rows = await db
    .select()
    .from(businessCalendar)
    .where(
      and(
        sql`${businessCalendar.date} >= ${from}`,
        sql`${businessCalendar.date} <= ${to}`,
      ),
    )
    .orderBy(businessCalendar.date);
  res.json({
    items: rows.map((r) => ({
      date: r.date,
      isBusinessDay: r.isBusinessDay,
      note: r.note,
    })),
  });
});

// ---------- Products: GET list + GET detail + PATCH ----------
router.get("/products", async (_req, res) => {
  const configuredId = getConfiguredProductId();
  const rows = await db.select().from(products).where(
    and(eq(products.isArchived, false), eq(products.id, configuredId))
  );
  res.json({
    items: rows.map((p) => ({
      id: p.id,
      externalId: p.externalId,
      name: p.name,
      feeRateAnnual: p.feeRateAnnual,
      feeBasisDays: p.feeBasisDays,
      decimalsCota: p.decimalsCota,
      decimalsUnits: p.decimalsUnits,
      activeFrom: p.activeFrom,
    })),
  });
});

router.get("/products/:id", async (req, res) => {
  if (!assertProductAccess(req.params.id as string, res)) return;
  const row = await db.select().from(products).where(eq(products.id, req.params.id as string)).limit(1);
  const p = row[0];
  if (!p) { res.status(404).json({ error: "product_not_found" }); return; }
  res.json({
    id: p.id,
    externalId: p.externalId,
    name: p.name,
    feeRateAnnual: p.feeRateAnnual,
    feeBasisDays: p.feeBasisDays,
    decimalsCota: p.decimalsCota,
    decimalsUnits: p.decimalsUnits,
    activeFrom: p.activeFrom,
  });
});

router.patch("/products/:id", requireRole("admin"), async (req, res) => {
  if (!assertProductAccess(req.params.id as string, res)) return;
  const body = req.body as Record<string, unknown>;
  const patch: {
    name?: string;
    feeRateAnnual?: string;
    feeBasisDays?: number;
    activeFrom?: string;
  } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length === 0) {
      res.status(400).json({ error: "invalid_payload", detail: "name must be a non-empty string" });
      return;
    }
    patch.name = body.name.trim();
  }
  if (body.feeRateAnnual !== undefined) {
    if (typeof body.feeRateAnnual !== "string" || !/^\d+(\.\d+)?$/.test(body.feeRateAnnual)) {
      res.status(400).json({ error: "invalid_payload", detail: "feeRateAnnual must be a decimal string like '0.02'" });
      return;
    }
    patch.feeRateAnnual = body.feeRateAnnual;
  }
  if (body.feeBasisDays !== undefined) {
    const n = Number(body.feeBasisDays);
    if (!Number.isInteger(n) || n < 1 || n > 366) {
      res.status(400).json({ error: "invalid_payload", detail: "feeBasisDays must be integer 1–366" });
      return;
    }
    patch.feeBasisDays = n;
  }
  if (body.activeFrom !== undefined) {
    if (typeof body.activeFrom !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.activeFrom)) {
      res.status(400).json({ error: "invalid_payload", detail: "activeFrom must be YYYY-MM-DD" });
      return;
    }
    patch.activeFrom = body.activeFrom;
  }
  if (Object.keys(patch).length === 0) {
    res.status(400).json({ error: "empty_patch" });
    return;
  }
  const id = req.params.id as string;
  const existing = await db.select().from(products).where(eq(products.id, id)).limit(1);
  if (!existing[0]) { res.status(404).json({ error: "product_not_found" }); return; }
  const updated = await db
    .update(products)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.feeRateAnnual !== undefined && { feeRateAnnual: patch.feeRateAnnual }),
      ...(patch.feeBasisDays !== undefined && { feeBasisDays: patch.feeBasisDays }),
      ...(patch.activeFrom !== undefined && { activeFrom: patch.activeFrom }),
    })
    .where(eq(products.id, id))
    .returning();
  const p = updated[0]!;
  res.json({
    id: p.id,
    externalId: p.externalId,
    name: p.name,
    feeRateAnnual: p.feeRateAnnual,
    feeBasisDays: p.feeBasisDays,
    decimalsCota: p.decimalsCota,
    decimalsUnits: p.decimalsUnits,
    activeFrom: p.activeFrom,
  });
});

export default router;
