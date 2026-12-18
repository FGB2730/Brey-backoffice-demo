import { Router, type IRouter, type Response } from "express";
import {
  db,
  products,
  navSnapshots,
  navBreakdownLines,
  calculationRuns,
  cotaHistory,
  unitLedger,
  fxPartnerUserPositionsSnapshot,
  fxPartnerUsers,
  auditEvents,
  dailyClosings,
  cashAccounts,
  assetPositions,
  assets,
  assetPrices,
  redemptionPayables,
  feeProvisions,
  feePayments,
  investmentRequests,
  redemptionRequests,
  pendingInvestmentAllocations,
  fxPartnerEvents,
} from "@workspace/db";
import { getFeeSummary } from "../services/fee-revenue";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { assertProductAccess, getConfiguredProductId } from "../middlewares/product-guard";

const router: IRouter = Router();

// ---------- helpers ----------
const csv = (res: Response, filename: string, header: string[], rows: string[][]): void => {
  const esc = (v: string): string => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body =
    header.join(",") +
    "\n" +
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

// ---------- products ----------
router.get("/products", async (_req, res) => {
  const configuredId = getConfiguredProductId();
  const rows = await db.select().from(products).where(
    and(eq(products.isArchived, false), eq(products.id, configuredId))
  ).orderBy(products.name);
  res.json({
    items: rows.map((p) => ({
      id: p.id,
      externalId: p.externalId,
      name: p.name,
      feeRateAnnual: p.feeRateAnnual,
      feeBasisDays: p.feeBasisDays,
      activeFrom: p.activeFrom,
    })),
  });
});

// ---------- latest closing (lightweight; for the wizard to show the operator the next date to close) ----------
router.get("/products/:productId/latest-closing", async (req, res) => {
  const productId = req.params.productId;
  if (!assertProductAccess(productId, res)) return;
  const [dc] = await db
    .select()
    .from(dailyClosings)
    .where(and(eq(dailyClosings.productId, productId), eq(dailyClosings.status, "closed")))
    .orderBy(desc(dailyClosings.businessDate))
    .limit(1);
  if (!dc) {
    res.json({ closed: false });
    return;
  }
  const [snap] = await db
    .select()
    .from(navSnapshots)
    .where(and(eq(navSnapshots.productId, productId), eq(navSnapshots.businessDate, dc.businessDate)))
    .limit(1);
  res.json({
    closed: true,
    businessDate: dc.businessDate,
    closedBy: dc.closedBy,
    closedAt: dc.closedAt,
    officialCota: snap?.officialCota ?? null,
  });
});

// ---------- pending operations summary (for the dashboard) ----------
router.get("/products/:productId/pending-operations", async (req, res) => {
  const productId = req.params.productId;
  if (!assertProductAccess(productId, res)) return;

  const [invAgg, redAgg, cotistasRows, feeSummary] = await Promise.all([
    db
      .select({
        cnt: sql<string>`COUNT(*)`,
        total: sql<string>`COALESCE(SUM(${investmentRequests.brlAmount}::numeric), 0)`,
      })
      .from(investmentRequests)
      .where(
        and(
          eq(investmentRequests.productId, productId),
          eq(investmentRequests.status, "pending_cotization"),
        ),
      ),
    db
      .select({
        cnt: sql<string>`COUNT(*)`,
        total: sql<string>`COALESCE(SUM(${redemptionRequests.unitsRequested}::numeric), 0)`,
      })
      .from(redemptionRequests)
      .where(
        and(
          eq(redemptionRequests.productId, productId),
          eq(redemptionRequests.status, "blocked"),
        ),
      ),
    db
      .select({ cnt: sql<string>`COUNT(*)` })
      .from(fxPartnerUserPositionsSnapshot)
      .where(
        and(
          eq(fxPartnerUserPositionsSnapshot.productId, productId),
          gt(sql`${fxPartnerUserPositionsSnapshot.unitsAvailable}::numeric`, sql`0`),
        ),
      ),
    getFeeSummary(productId),
  ]);

  res.json({
    pendingInvestments: {
      count: Number(invAgg[0]?.cnt ?? 0),
      totalBrl: invAgg[0]?.total ?? "0",
    },
    pendingRedemptions: {
      count: Number(redAgg[0]?.cnt ?? 0),
      totalUnits: redAgg[0]?.total ?? "0",
    },
    cotistasCount: Number(cotistasRows[0]?.cnt ?? 0),
    feeSummary: {
      totalProvisioned: feeSummary.totalProvisioned,
      totalPaid: feeSummary.totalPaid,
      payable: feeSummary.unpaidBalance,
    },
  });
});

// ---------- closings list ----------
router.get("/closings", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const dcs = await db
    .select()
    .from(dailyClosings)
    .where(eq(dailyClosings.productId, productId))
    .orderBy(desc(dailyClosings.businessDate));
  const snaps = await db
    .select()
    .from(navSnapshots)
    .where(eq(navSnapshots.productId, productId));
  const snapByDate = new Map(snaps.map((s) => [s.businessDate, s]));
  res.json({
    items: dcs.map((c) => {
      const s = snapByDate.get(c.businessDate);
      return {
        productId: c.productId,
        businessDate: c.businessDate,
        status: c.status,
        closedBy: c.closedBy,
        closedAt: c.closedAt,
        officialCota: s?.officialCota ?? null,
        postBatchEconomicNav: s?.postBatchEconomicNav ?? null,
        unitsOutstandingAfterBatch: s?.unitsOutstandingAfterBatch ?? null,
      };
    }),
  });
});

// ---------- nav snapshot detail (with breakdown lines) ----------
router.get("/nav-snapshots/:businessDate", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const businessDate = req.params.businessDate;
  const [snap] = await db
    .select()
    .from(navSnapshots)
    .where(
      and(eq(navSnapshots.productId, productId), eq(navSnapshots.businessDate, businessDate)),
    )
    .limit(1);
  if (!snap) {
    res.status(404).json({ error: "snapshot not found" });
    return;
  }
  const lines = await db
    .select()
    .from(navBreakdownLines)
    .where(eq(navBreakdownLines.snapshotId, snap.id));
  const [run] = await db
    .select()
    .from(calculationRuns)
    .where(
      and(
        eq(calculationRuns.productId, productId),
        eq(calculationRuns.businessDate, businessDate),
        eq(calculationRuns.kind, "closing"),
      ),
    )
    .orderBy(desc(calculationRuns.startedAt))
    .limit(1);
  res.json({
    snapshot: snap,
    breakdownLines: lines.map((l) => ({
      id: l.id,
      lineType: l.lineType,
      label: l.label,
      amount: l.amount,
      includedInNav: l.includedInNav,
      relatedEntityType: l.relatedEntityType,
      relatedEntityId: l.relatedEntityId,
    })),
    calculationRun: run
      ? {
          id: run.id,
          engineVersion: run.engineVersion,
          inputHash: run.inputHash,
          outputHash: run.outputHash,
          warnings: run.warnings,
          blockingValidations: run.blockingValidations,
          status: run.status,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          startedBy: run.startedBy,
        }
      : null,
  });
});

// ---------- nav snapshots list (with CSV) ----------
router.get("/nav-snapshots", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select()
    .from(navSnapshots)
    .where(eq(navSnapshots.productId, productId))
    .orderBy(desc(navSnapshots.businessDate));
  if (req.query.format === "csv") {
    csv(
      res,
      `nav-snapshots-${productId}.csv`,
      [
        "business_date",
        "pre_batch_economic_nav",
        "units_outstanding_before_batch",
        "official_cota",
        "post_batch_economic_nav",
        "units_outstanding_after_batch",
        "fee_provision_today",
        "batch_investment_amount",
        "batch_units_issued",
        "batch_redemption_amount",
        "batch_units_burned",
        "redemptions_payable_created",
        "pending_investment_exclusion_released",
      ],
      rows.map((r) => [
        r.businessDate,
        r.preBatchEconomicNav,
        r.unitsOutstandingBeforeBatch,
        r.officialCota,
        r.postBatchEconomicNav,
        r.unitsOutstandingAfterBatch,
        r.feeProvisionToday,
        r.batchInvestmentAmount,
        r.batchUnitsIssued,
        r.batchRedemptionAmount,
        r.batchUnitsBurned,
        r.redemptionsPayableCreated,
        r.pendingInvestmentExclusionReleased,
      ]),
    );
    return;
  }
  res.json({ items: rows });
});

// ---------- cota history (with CSV; joins nav snapshot for NAV pós-batch) ----------
router.get("/cota-history", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select({
      productId: cotaHistory.productId,
      businessDate: cotaHistory.businessDate,
      cotaValue: cotaHistory.cotaValue,
      unitsOutstandingAfterBatch: cotaHistory.unitsOutstandingAfterBatch,
      snapshotId: cotaHistory.snapshotId,
      postBatchEconomicNav: navSnapshots.postBatchEconomicNav,
    })
    .from(cotaHistory)
    .leftJoin(navSnapshots, eq(navSnapshots.id, cotaHistory.snapshotId))
    .where(eq(cotaHistory.productId, productId))
    .orderBy(desc(cotaHistory.businessDate));
  if (req.query.format === "csv") {
    csv(
      res,
      `cota-history-${productId}.csv`,
      ["business_date", "cota_value", "units_outstanding_after_batch", "post_batch_economic_nav"],
      rows.map((r) => [
        r.businessDate,
        r.cotaValue,
        r.unitsOutstandingAfterBatch,
        r.postBatchEconomicNav ?? "",
      ]),
    );
    return;
  }
  res.json({ items: rows });
});

// ---------- positions (snapshot rows) (with CSV) ----------
router.get("/positions", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select({
      p: fxPartnerUserPositionsSnapshot,
      userName: fxPartnerUsers.name,
      userDocument: fxPartnerUsers.document,
    })
    .from(fxPartnerUserPositionsSnapshot)
    .leftJoin(
      fxPartnerUsers,
      and(
        eq(fxPartnerUsers.productId, fxPartnerUserPositionsSnapshot.productId),
        eq(fxPartnerUsers.fxPartnerUserId, fxPartnerUserPositionsSnapshot.fxPartnerUserId),
      ),
    )
    .where(eq(fxPartnerUserPositionsSnapshot.productId, productId));
  if (req.query.format === "csv") {
    csv(
      res,
      `positions-${productId}.csv`,
      ["fx_partner_user_id", "user_name", "user_document", "units_total", "units_blocked", "units_available"],
      rows.map(({ p, userName, userDocument }) => [
        p.fxPartnerUserId, userName ?? "", userDocument ?? "",
        p.unitsTotal, p.unitsBlocked, p.unitsAvailable,
      ]),
    );
    return;
  }
  res.json({
    items: rows.map(({ p, userName, userDocument }) => ({
      fxPartnerUserId: p.fxPartnerUserId,
      userName: userName ?? null,
      userDocument: userDocument ?? null,
      unitsTotal: p.unitsTotal,
      unitsBlocked: p.unitsBlocked,
      unitsAvailable: p.unitsAvailable,
    })),
    note: "snapshot is derived from the ledger; see /ledger/:userId for replay",
  });
});

// ---------- per-user ledger movement history + derived totals ----------
router.get("/ledger/:fxPartnerUserId", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const fxPartnerUserId = req.params.fxPartnerUserId;
  const rows = await db
    .select()
    .from(unitLedger)
    .where(
      and(eq(unitLedger.productId, productId), eq(unitLedger.fxPartnerUserId, fxPartnerUserId)),
    )
    .orderBy(unitLedger.createdAt);
  const agg = await db
    .select({
      out: sql<string>`COALESCE(SUM(${unitLedger.unitsDeltaOutstanding}), 0)`,
      blocked: sql<string>`COALESCE(SUM(${unitLedger.unitsDeltaBlocked}), 0)`,
    })
    .from(unitLedger)
    .where(
      and(eq(unitLedger.productId, productId), eq(unitLedger.fxPartnerUserId, fxPartnerUserId)),
    );
  const outstanding = Number(agg[0]?.out ?? "0");
  const blocked = Number(agg[0]?.blocked ?? "0");
  res.json({
    fxPartnerUserId,
    derived: {
      unitsOutstanding: outstanding.toFixed(8),
      unitsBlocked: blocked.toFixed(8),
      unitsAvailable: (outstanding - blocked).toFixed(8),
    },
    movements: rows.map((r) => ({
      id: r.id,
      businessDate: r.businessDate,
      movementType: r.movementType,
      unitsDeltaOutstanding: r.unitsDeltaOutstanding,
      unitsDeltaBlocked: r.unitsDeltaBlocked,
      cotaUsed: r.cotaUsed,
      relatedEntityType: r.relatedEntityType,
      relatedEntityId: r.relatedEntityId,
      reason: r.reason,
      createdAt: r.createdAt,
      createdBy: r.createdBy,
    })),
  });
});

// ---------- audit log (with CSV; supports from/to date filters) ----------
router.get("/audit-logs", async (req, res) => {
  // Product guard: if the client sends a productId it must match the configured
  // product. Absence is allowed — the audit_events table has no product_id
  // column (global schema); in a single-product deployment all events belong
  // to the configured product's context. A non-matching productId is denied.
  const queriedProductId =
    typeof req.query.productId === "string" ? req.query.productId : undefined;
  if (queriedProductId && !assertProductAccess(queriedProductId, res)) return;

  const from = typeof req.query.from === "string" ? req.query.from : null;
  const to = typeof req.query.to === "string" ? req.query.to : null;
  // Convert Brasília-day boundaries (UTC-3, no DST) to UTC ISO strings so the
  // operator's date picker matches the wall time they see in the table.
  // 00:00 BRT = 03:00 UTC; 23:59:59.999 BRT next-day = 02:59:59.999 UTC of the
  // following calendar day.
  const fromUtc = from ? `${from}T03:00:00.000Z` : null;
  const toUtc = to ? new Date(Date.UTC(
    Number(to.slice(0, 4)),
    Number(to.slice(5, 7)) - 1,
    Number(to.slice(8, 10)) + 1,
    2, 59, 59, 999,
  )).toISOString() : null;
  const whereParts = [] as ReturnType<typeof sql>[];
  if (fromUtc) whereParts.push(sql`${auditEvents.createdAt} >= ${fromUtc}`);
  if (toUtc) whereParts.push(sql`${auditEvents.createdAt} <= ${toUtc}`);
  const baseQuery = db.select().from(auditEvents);
  const rows = await (whereParts.length
    ? baseQuery.where(sql.join(whereParts, sql` AND `))
    : baseQuery
  ).orderBy(desc(auditEvents.createdAt));
  if (req.query.format === "csv") {
    csv(
      res,
      `audit-logs.csv`,
      ["created_at", "actor", "entity_type", "entity_id", "action", "reason", "before", "after"],
      rows.map((r) => [
        r.createdAt.toISOString(),
        r.actor,
        r.entityType,
        r.entityId,
        r.action,
        r.reason ?? "",
        r.before == null ? "" : JSON.stringify(r.before),
        r.after == null ? "" : JSON.stringify(r.after),
      ]),
    );
    return;
  }
  res.json({ items: rows });
});

// ---------- closing inputs preview (for the wizard) ----------
// Returns the values the wizard needs to display BEFORE running closing:
// current cash, asset positions w/ today's prices, pending allocations, fee
// payable carry-forward, open investments/redemptions about to be cotized.
router.get("/closing-inputs", async (req, res) => {
  const productId = requireProductId(req);
  const businessDate =
    typeof req.query.businessDate === "string" ? req.query.businessDate : null;
  if (!productId || !businessDate) {
    res
      .status(400)
      .json({ error: "productId and businessDate query parameters required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const cashRows = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, productId));
  const posRows = await db
    .select({
      assetId: assetPositions.assetId,
      ticker: assets.ticker,
      quantity: assetPositions.quantity,
      avgCost: assetPositions.avgCost,
    })
    .from(assetPositions)
    .innerJoin(assets, eq(assetPositions.assetId, assets.id))
    .where(eq(assetPositions.productId, productId));
  const positionsWithPrices = await Promise.all(
    posRows.map(async (p) => {
      const [price] = await db
        .select()
        .from(assetPrices)
        .where(and(eq(assetPrices.assetId, p.assetId), eq(assetPrices.businessDate, businessDate)))
        .limit(1);
      return {
        ticker: p.ticker,
        quantity: p.quantity,
        avgCost: p.avgCost,
        closePrice: price?.closePrice ?? null,
      };
    }),
  );
  const pendingAllocs = await db
    .select({
      id: pendingInvestmentAllocations.id,
      productId: pendingInvestmentAllocations.productId,
      investmentRequestId: pendingInvestmentAllocations.investmentRequestId,
      allocationType: pendingInvestmentAllocations.allocationType,
      amountBrlAtAllocation: pendingInvestmentAllocations.amountBrlAtAllocation,
      assetTicker: pendingInvestmentAllocations.assetTicker,
      assetQuantity: pendingInvestmentAllocations.assetQuantity,
      cashAccountId: pendingInvestmentAllocations.cashAccountId,
      createdAtBusinessDate: pendingInvestmentAllocations.createdAtBusinessDate,
      releasedAtBusinessDate: pendingInvestmentAllocations.releasedAtBusinessDate,
      reason: pendingInvestmentAllocations.reason,
      fxPartnerUserId: investmentRequests.fxPartnerUserId,
    })
    .from(pendingInvestmentAllocations)
    .innerJoin(investmentRequests, eq(pendingInvestmentAllocations.investmentRequestId, investmentRequests.id))
    .where(
      and(
        eq(pendingInvestmentAllocations.productId, productId),
        isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
      ),
    );
  const rawInvestments = await db
    .select({
      id: investmentRequests.id,
      fxPartnerUserId: investmentRequests.fxPartnerUserId,
      brlAmount: investmentRequests.brlAmount,
      requestBusinessDate: investmentRequests.requestBusinessDate,
      cotizationBusinessDate: investmentRequests.cotizationBusinessDate,
      rawPayload: fxPartnerEvents.rawPayload,
    })
    .from(investmentRequests)
    .leftJoin(fxPartnerEvents, eq(investmentRequests.eventId, fxPartnerEvents.id))
    .where(
      and(
        eq(investmentRequests.productId, productId),
        eq(investmentRequests.cotizationBusinessDate, businessDate),
        eq(investmentRequests.status, "pending_cotization"),
      ),
    );
  const openInvestments = rawInvestments.map((r) => ({
    id: r.id,
    investorName: ((r.rawPayload as Record<string, unknown> | null)?.investorName as string | null) ?? null,
    fxPartnerUserId: r.fxPartnerUserId,
    brlAmount: r.brlAmount,
    requestBusinessDate: r.requestBusinessDate,
    cotizationBusinessDate: r.cotizationBusinessDate,
  }));
  const rawRedemptions = await db
    .select({
      id: redemptionRequests.id,
      fxPartnerUserId: redemptionRequests.fxPartnerUserId,
      unitsRequested: redemptionRequests.unitsRequested,
      requestBusinessDate: redemptionRequests.requestBusinessDate,
      cotizationBusinessDate: redemptionRequests.cotizationBusinessDate,
      paymentBusinessDate: redemptionRequests.paymentBusinessDate,
      rawPayload: fxPartnerEvents.rawPayload,
    })
    .from(redemptionRequests)
    .leftJoin(fxPartnerEvents, eq(redemptionRequests.eventId, fxPartnerEvents.id))
    .where(
      and(
        eq(redemptionRequests.productId, productId),
        eq(redemptionRequests.cotizationBusinessDate, businessDate),
        eq(redemptionRequests.status, "blocked"),
      ),
    );
  const openRedemptions = rawRedemptions.map((r) => ({
    id: r.id,
    investorName: ((r.rawPayload as Record<string, unknown> | null)?.investorName as string | null) ?? null,
    fxPartnerUserId: r.fxPartnerUserId,
    unitsRequested: r.unitsRequested,
    requestBusinessDate: r.requestBusinessDate,
    cotizationBusinessDate: r.cotizationBusinessDate,
    paymentBusinessDate: r.paymentBusinessDate,
  }));
  const openPayables = await db
    .select()
    .from(redemptionPayables)
    .where(
      and(
        eq(redemptionPayables.productId, productId),
        eq(redemptionPayables.status, "open"),
      ),
    );
  const provisions = await db
    .select()
    .from(feeProvisions)
    .where(eq(feeProvisions.productId, productId));
  const payments = await db
    .select()
    .from(feePayments)
    .where(eq(feePayments.productId, productId));
  res.json({
    productId,
    businessDate,
    cashAccounts: cashRows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      currentBalance: c.currentBalance,
    })),
    assetPositions: positionsWithPrices,
    pendingAllocations: pendingAllocs,
    openInvestments,
    openRedemptions,
    openRedemptionPayables: openPayables,
    feeProvisions: provisions,
    feePayments: payments,
  });
});

export default router;
