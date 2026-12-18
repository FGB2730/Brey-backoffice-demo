import { Router } from "express";
import { eq, and, desc, asc, lt, gte, lte, sql } from "drizzle-orm";
import {
  db,
  fxPartnerEvents,
  investmentRequests,
  redemptionRequests,
  redemptionPayables,
  fxPartnerPayouts,
  cotaHistory,
  navSnapshots,
  fxPartnerUserPositionsSnapshot,
  unitLedger,
} from "@workspace/db";
import { D, toUnits, toMoney } from "@workspace/calc";
import { validateFxPartnerApiKey } from "../middlewares/validateFxPartnerApiKey";
import { getConfiguredProductId } from "../middlewares/product-guard";

// ---------------------------------------------------------------------------
// FX Partner polling — machine-authenticated, read-only endpoints.
//
// All routes use the x-api-key header (FX_PARTNER_POLLING_API_KEY).
// Scoped to the single fund product (BREY_PRODUCT_ID).
// Strictly read-only: no writes, no financial logic, no Clerk.
// ---------------------------------------------------------------------------

// Maximum entries returned by the cota-history endpoint.
const COTA_HISTORY_MAX_ENTRIES = 400;

// How many cota dates constitute the default window (offset-based lookup on cota_history).
const COTA_HISTORY_DEFAULT_DATES = 90;

type FxPartnerStatus =
  | "pending_cotization"
  | "pending_payment"
  | "completed"
  | "paid"
  | "rejected";

function deriveInvestmentStatus(irStatus: string): FxPartnerStatus {
  switch (irStatus) {
    case "cotized":
      return "completed";
    case "rejected":
      return "rejected";
    default:
      return "pending_cotization";
  }
}

function deriveRedemptionStatus(
  rrStatus: string,
  payoutStatus: string | null,
): FxPartnerStatus {
  if (rrStatus === "cancelled") return "rejected";
  if (rrStatus === "blocked") return "pending_cotization";
  if (payoutStatus === "paid" || payoutStatus === "reconciled") return "paid";
  if (rrStatus === "cotized" || rrStatus === "payable_created") return "pending_payment";
  return "pending_cotization";
}

const router = Router();

// ---------------------------------------------------------------------------
// GET /api/fx-partner/transactions/:transactionId/status
// ---------------------------------------------------------------------------
router.get("/transactions/:transactionId/status", validateFxPartnerApiKey, async (req, res) => {
  const transactionId = req.params["transactionId"] as string;

  let productId: string;
  try {
    productId = getConfiguredProductId();
  } catch {
    res.status(503).json({ error: "product_not_configured" });
    return;
  }

  // A1 — deterministic payout selection: ORDER BY fxPartnerPayouts.createdAt DESC
  // NULLS LAST so the most recent payout row wins when a redemption has more
  // than one redemption_payable (the uniqueIndex ensures at most one payout per
  // payable, but there can be multiple payables per request).
  const rows = await db
    .select({
      kind: fxPartnerEvents.kind,
      rawPayload: fxPartnerEvents.rawPayload,
      createdAt: fxPartnerEvents.createdAt,
      irStatus: investmentRequests.status,
      irCotizationDate: investmentRequests.cotizationBusinessDate,
      irCotaUsed: investmentRequests.cotaUsed,
      irUnitsIssued: investmentRequests.unitsIssued,
      rrStatus: redemptionRequests.status,
      rrCotizationDate: redemptionRequests.cotizationBusinessDate,
      rrPaymentDate: redemptionRequests.paymentBusinessDate,
      rrCotaUsed: redemptionRequests.cotaUsed,
      rrBrlAmountDue: redemptionRequests.brlAmountDue,
      payoutStatus: fxPartnerPayouts.status,
    })
    .from(fxPartnerEvents)
    .leftJoin(investmentRequests, eq(investmentRequests.eventId, fxPartnerEvents.id))
    .leftJoin(redemptionRequests, eq(redemptionRequests.eventId, fxPartnerEvents.id))
    .leftJoin(redemptionPayables, eq(redemptionPayables.redemptionRequestId, redemptionRequests.id))
    .leftJoin(fxPartnerPayouts, eq(fxPartnerPayouts.redemptionPayableId, redemptionPayables.id))
    .where(
      and(
        eq(fxPartnerEvents.productId, productId),
        eq(fxPartnerEvents.source, "fx-partner"),
        eq(fxPartnerEvents.externalEventId, transactionId),
      ),
    )
    .orderBy(desc(fxPartnerPayouts.createdAt))
    .limit(1);

  if (rows.length === 0) {
    res.status(404).json({ error: "not_found" });
    return;
  }

  const row = rows[0]!;
  const { kind } = row;
  const rawPayload = row.rawPayload as Record<string, unknown> | null;
  const investmentId = (rawPayload?.["investment_id"] as string | undefined) ?? null;

  let status: FxPartnerStatus;
  let cotizationDate: string | null = null;
  let paymentDate: string | null = null;
  let unitsIssued: string | null = null;
  let brlAmountDue: string | null = null;
  let cotaUsed: string | null = null;

  if (kind === "investment") {
    const irStatus = row.irStatus ?? "pending_cotization";
    status = deriveInvestmentStatus(irStatus);
    // A2 — always return dates when known in the DB, even pre-completion.
    cotizationDate = row.irCotizationDate ?? null;
    if (status === "completed") {
      unitsIssued = row.irUnitsIssued ?? null;
      cotaUsed = row.irCotaUsed ?? null;
    }
  } else {
    const rrStatus = row.rrStatus ?? "blocked";
    const payoutStatus = row.payoutStatus ?? null;
    status = deriveRedemptionStatus(rrStatus, payoutStatus);
    // A2 — always return dates when known in the DB, regardless of status.
    cotizationDate = row.rrCotizationDate ?? null;
    paymentDate = row.rrPaymentDate ?? null;
    if (status === "pending_payment" || status === "paid") {
      brlAmountDue = row.rrBrlAmountDue ?? null;
      cotaUsed = row.rrCotaUsed ?? null;
    }
  }

  res.json({
    transaction_id: transactionId,
    investment_id: investmentId,
    kind,
    status,
    rejection_reason: null,
    cotization_date: cotizationDate,
    payment_date: paymentDate,
    units_issued: unitsIssued,
    brl_amount_due: brlAmountDue,
    cota_used: cotaUsed,
    created_at: row.createdAt.toISOString(),
  });
});

// ---------------------------------------------------------------------------
// GET /api/fx-partner/cota/latest
// Returns the most recent closed cota from cota_history, joined to
// nav_snapshots for the published_at timestamp.
// ---------------------------------------------------------------------------
router.get("/cota/latest", validateFxPartnerApiKey, async (_req, res) => {
  let productId: string;
  try {
    productId = getConfiguredProductId();
  } catch {
    res.status(503).json({ error: "product_not_configured" });
    return;
  }

  // LEFT JOIN so a cota_history row without a matching snapshot (orphaned)
  // still surfaces rather than silently returning 404.
  const rows = await db
    .select({
      businessDate: cotaHistory.businessDate,
      cotaValue: cotaHistory.cotaValue,
      unitsOutstanding: cotaHistory.unitsOutstandingAfterBatch,
      publishedAt: navSnapshots.createdAt,
    })
    .from(cotaHistory)
    .leftJoin(navSnapshots, eq(navSnapshots.id, cotaHistory.snapshotId))
    .where(eq(cotaHistory.productId, productId))
    .orderBy(desc(cotaHistory.businessDate))
    .limit(1);

  if (rows.length === 0) {
    res.status(404).json({ error: "no_cota_available" });
    return;
  }

  const row = rows[0]!;
  res.json({
    business_date: row.businessDate,
    cota_value: row.cotaValue,
    units_outstanding: row.unitsOutstanding,
    published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
  });
});

// ---------------------------------------------------------------------------
// GET /api/fx-partner/clients/:userId/position
// Returns the live position snapshot for a single user.
// ---------------------------------------------------------------------------
router.get("/clients/:userId/position", validateFxPartnerApiKey, async (req, res) => {
  const userId = req.params["userId"] as string;

  let productId: string;
  try {
    productId = getConfiguredProductId();
  } catch {
    res.status(503).json({ error: "product_not_configured" });
    return;
  }

  const rows = await db
    .select()
    .from(fxPartnerUserPositionsSnapshot)
    .where(
      and(
        eq(fxPartnerUserPositionsSnapshot.productId, productId),
        eq(fxPartnerUserPositionsSnapshot.fxPartnerUserId, userId),
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    res.status(404).json({ error: "client_not_found" });
    return;
  }

  const row = rows[0]!;
  res.json({
    user_id: row.fxPartnerUserId,
    product_id: row.productId,
    units_total: row.unitsTotal,
    units_blocked: row.unitsBlocked,
    units_available: row.unitsAvailable,
    snapshot_updated_at: row.updatedAt.toISOString(),
  });
});

// ---------------------------------------------------------------------------
// GET /api/fx-partner/clients/:userId/cota-history
// Per-date running unit balance joined to the official cota for each date.
//
// Query params:
//   from  YYYY-MM-DD  inclusive start (default: 90th-most-recent cota date)
//   to    YYYY-MM-DD  inclusive end   (default: today)
//
// Cap: COTA_HISTORY_MAX_ENTRIES (400). brl_value_estimate is informational
// only (units_total × cota_value rounded to 2dp) — not an authoritative NAV.
// ---------------------------------------------------------------------------
router.get("/clients/:userId/cota-history", validateFxPartnerApiKey, async (req, res) => {
  const userId = req.params["userId"] as string;
  const fromParam = typeof req.query["from"] === "string" ? req.query["from"] : undefined;
  const toParam = typeof req.query["to"] === "string" ? req.query["to"] : undefined;

  // Basic YYYY-MM-DD validation
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (fromParam && !dateRe.test(fromParam)) {
    res.status(400).json({ error: "invalid_param", message: "from must be YYYY-MM-DD" });
    return;
  }
  if (toParam && !dateRe.test(toParam)) {
    res.status(400).json({ error: "invalid_param", message: "to must be YYYY-MM-DD" });
    return;
  }

  let productId: string;
  try {
    productId = getConfiguredProductId();
  } catch {
    res.status(503).json({ error: "product_not_configured" });
    return;
  }

  const effectiveTo = toParam ?? new Date().toISOString().slice(0, 10);

  // Default from: the start of the last COTA_HISTORY_DEFAULT_DATES closed dates.
  // We look up the 90th-most-recent business_date in cota_history for this product
  // so the window is expressed in closed business dates, not calendar days.
  let effectiveFrom: string;
  if (fromParam) {
    effectiveFrom = fromParam;
  } else {
    const anchorRows = await db
      .select({ businessDate: cotaHistory.businessDate })
      .from(cotaHistory)
      .where(eq(cotaHistory.productId, productId))
      .orderBy(desc(cotaHistory.businessDate))
      .offset(COTA_HISTORY_DEFAULT_DATES - 1)
      .limit(1);
    // If fewer than 90 dates exist, start from the beginning of time.
    effectiveFrom = anchorRows[0]?.businessDate ?? "1900-01-01";
  }

  // Opening balance: Decimal arithmetic (40-digit, ROUND_HALF_EVEN — same
  // configuration as lib/calc) so no floating-point error accumulates.
  const [openingRow] = await db
    .select({
      balance: sql<string>`COALESCE(SUM(${unitLedger.unitsDeltaOutstanding}), '0')`,
    })
    .from(unitLedger)
    .where(
      and(
        eq(unitLedger.productId, productId),
        eq(unitLedger.fxPartnerUserId, userId),
        lt(unitLedger.businessDate, effectiveFrom),
      ),
    );
  let runningBalance = D(openingRow?.balance ?? "0");

  // Per-date movement totals within the window for this user.
  const movementRows = await db
    .select({
      businessDate: unitLedger.businessDate,
      delta: sql<string>`SUM(${unitLedger.unitsDeltaOutstanding})`,
    })
    .from(unitLedger)
    .where(
      and(
        eq(unitLedger.productId, productId),
        eq(unitLedger.fxPartnerUserId, userId),
        gte(unitLedger.businessDate, effectiveFrom),
        lte(unitLedger.businessDate, effectiveTo),
      ),
    )
    .groupBy(unitLedger.businessDate)
    .orderBy(asc(unitLedger.businessDate));

  // Decimal map: date → Decimal delta (never a JS number)
  const movementByDate = new Map<string, ReturnType<typeof D>>();
  for (const m of movementRows) {
    movementByDate.set(m.businessDate, D(m.delta));
  }

  // Official cota entries for the window (one per closed business date).
  // Limit to cap + 1 to detect overflow without fetching unbounded rows.
  const cotaRows = await db
    .select({
      businessDate: cotaHistory.businessDate,
      cotaValue: cotaHistory.cotaValue,
    })
    .from(cotaHistory)
    .where(
      and(
        eq(cotaHistory.productId, productId),
        gte(cotaHistory.businessDate, effectiveFrom),
        lte(cotaHistory.businessDate, effectiveTo),
      ),
    )
    .orderBy(asc(cotaHistory.businessDate))
    .limit(COTA_HISTORY_MAX_ENTRIES + 1);

  const capped = cotaRows.length > COTA_HISTORY_MAX_ENTRIES;
  const cotaSlice = capped ? cotaRows.slice(0, COTA_HISTORY_MAX_ENTRIES) : cotaRows;

  // Build entries with cumulative running Decimal balance per cota date.
  // All arithmetic is string → Decimal → string; no JS number is used.
  const entries = cotaSlice.map((c) => {
    const delta = movementByDate.get(c.businessDate);
    if (delta) runningBalance = runningBalance.plus(delta);
    // brl_value_estimate is informational only — not an authoritative NAV figure.
    const brlEstimate = toMoney(runningBalance.times(D(c.cotaValue)));
    return {
      business_date: c.businessDate,
      cota_value: c.cotaValue,
      units_total: toUnits(runningBalance),
      brl_value_estimate: brlEstimate,
    };
  });

  res.json({
    user_id: userId,
    product_id: productId,
    capped: capped || undefined,
    entries,
  });
});

export default router;
