// Phase 4 — Liquidity planning service.
//
// Purpose: estimate the BRL cash needed to honor each pending redemption and
// suggest an LFTS11 sale quantity (integer-rounded up). Pending-investment
// cash can be allocated as a "ponte de liquidez" to reduce or zero the sale
// suggestion. NONE of this changes cota, NAV, units, or any closing data.
//
// Formula (per pending redemption):
//   estimatedBrlAmount      = unitsBlocked × latestOfficialCota
//   estimatedNetCashNeed    = estimatedBrlAmount
//                             − freeOperationalCash
//                             − bridgeAllocatedForThisPlan
//   suggestedLfts11Qty      = max(0, ceil(estimatedNetCashNeed /
//                                          latestLfts11Price))
//
// If estimatedNetCashNeed <= 0  → status="no_sale_needed", qty=0.
// If estimatedNetCashNeed > 0   → status="sale_suggested".
// At cotization, the closing engine writes the payable; we then call
// confirmFinalAmountAfterCotization to lock the finalBrlAmount.
import {
  db,
  liquidityPlans,
  liquidityBridgeAllocations,
  redemptionRequests,
  redemptionPayables,
  fxPartnerPayouts,
  investmentRequests,
  cotaHistory,
  assets,
  assetPrices,
  auditEvents,
  businessCalendar,
  trades,
} from "@workspace/db";
import { and, eq, ne, sql, desc, isNull } from "drizzle-orm";
import { lockProduct } from "./locks";
import { getConfiguredProductId } from "../middlewares/product-guard";
import {
  getCashDecomposition,
  getPendingInvestmentRemainingBridgeable,
} from "./cash-decomposition";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class LiquidityPlanningError extends Error {
  constructor(public code: string, message: string, public httpStatus = 400) {
    super(message);
    this.name = "LiquidityPlanningError";
  }
}

const toCents = (s: string): bigint => {
  const m = /^(-?)(\d+)(?:\.(\d{0,2}))?\d*$/.exec((s ?? "0").trim());
  if (!m) return 0n;
  const sign = m[1] === "-" ? -1n : 1n;
  const whole = BigInt(m[2]);
  const frac = (m[3] ?? "").padEnd(2, "0");
  return sign * (whole * 100n + BigInt(frac));
};

const fromCents = (c: bigint): string => {
  const neg = c < 0n;
  const abs = neg ? -c : c;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
};

// Decimal multiplication preserving cents precision.
// units (DEC_28_8) × cota (DEC_20_8) → BRL (DEC_20_2) rounded HALF_UP.
const mulUnitsByCota = (unitsStr: string, cotaStr: string): string => {
  const sanitize = (s: string): { sign: bigint; whole: bigint; frac: string } => {
    const t = (s ?? "0").trim();
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t);
    if (!m) throw new Error(`invalid number: ${s}`);
    return {
      sign: m[1] === "-" ? -1n : 1n,
      whole: BigInt(m[2]),
      frac: m[3] ?? "",
    };
  };
  const u = sanitize(unitsStr);
  const c = sanitize(cotaStr);
  const uScaled = u.whole * 10n ** BigInt(u.frac.length) + BigInt(u.frac || "0");
  const cScaled = c.whole * 10n ** BigInt(c.frac.length) + BigInt(c.frac || "0");
  const product = u.sign * c.sign * uScaled * cScaled;
  const totalFracDigits = u.frac.length + c.frac.length;
  // Round HALF_UP to 2 decimals (cents).
  if (totalFracDigits <= 2) {
    const scaled = product * 10n ** BigInt(2 - totalFracDigits);
    return fromCents(scaled);
  }
  const divisor = 10n ** BigInt(totalFracDigits - 2);
  const absProduct = product < 0n ? -product : product;
  const halfDivisor = divisor / 2n;
  const rounded = (absProduct + halfDivisor) / divisor;
  return fromCents(product < 0n ? -rounded : rounded);
};

// Brasília "today".
const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;
export const todayInBrasilia = (now: Date = new Date()): string => {
  return new Date(now.getTime() + BRT_OFFSET_MS).toISOString().slice(0, 10);
};

export const nextBusinessDay = async (
  fromDate: string,
  exec: typeof db | Tx = db,
): Promise<string> => {
  // Look up to 14 days forward; tests' calendars cover at least that.
  for (let i = 1; i <= 30; i++) {
    const d = new Date(`${fromDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const [row] = await exec
      .select()
      .from(businessCalendar)
      .where(eq(businessCalendar.date, iso))
      .limit(1);
    if (row && row.isBusinessDay) return iso;
  }
  throw new LiquidityPlanningError(
    "no_business_day_in_range",
    `no business day found within 30 days after ${fromDate}`,
  );
};

const getLatestOfficialCota = async (
  productId: string,
  exec: typeof db | Tx = db,
): Promise<string | null> => {
  const [row] = await exec
    .select({ cota: cotaHistory.cotaValue, date: cotaHistory.businessDate })
    .from(cotaHistory)
    .where(eq(cotaHistory.productId, productId))
    .orderBy(desc(cotaHistory.businessDate))
    .limit(1);
  return row?.cota ?? null;
};

const getLatestLfts11Price = async (
  exec: typeof db | Tx = db,
): Promise<string | null> => {
  const [asset] = await exec
    .select()
    .from(assets)
    .where(eq(assets.ticker, "LFTS11"))
    .limit(1);
  if (!asset) return null;
  const [price] = await exec
    .select()
    .from(assetPrices)
    .where(eq(assetPrices.assetId, asset.id))
    .orderBy(desc(assetPrices.businessDate))
    .limit(1);
  return price?.closePrice ?? null;
};

const sumBridgeForPlan = async (
  exec: typeof db | Tx,
  planId: string,
): Promise<string> => {
  const r = await exec
    .select({
      s: sql<string>`COALESCE(SUM(${liquidityBridgeAllocations.amountBrl}), 0)::text`,
    })
    .from(liquidityBridgeAllocations)
    .where(
      and(
        eq(liquidityBridgeAllocations.liquidityPlanId, planId),
        sql`${liquidityBridgeAllocations.status} IN ('planned','used')`,
      ),
    );
  return r[0]?.s ?? "0";
};

// Integer ceil division: ceil(needCents / priceCents_per_unit) where the
// LFTS11 price is given in BRL-with-decimals; rounded UP to next whole unit.
const ceilEtfQty = (needCents: bigint, priceStr: string): number => {
  if (needCents <= 0n) return 0;
  const priceCents = toCents(priceStr);
  if (priceCents <= 0n) return 0;
  // ceil(needCents / priceCents)
  const q = (needCents + priceCents - 1n) / priceCents;
  // Cap to safe int range; LFTS11 sale quantities for an MVP product are
  // well under 2^31.
  return Number(q > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : q);
};

export type LiquidityPlanRow = {
  id: string;
  productId: string;
  redemptionRequestId: string;
  fxPartnerUserId: string;
  unitsBlocked: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  expectedPaymentBusinessDate: string;
  latestOfficialCota: string | null;
  estimatedBrlAmount: string | null;
  finalBrlAmount: string | null;
  freeOperationalCashSnapshot: string;
  pendingInvestmentCashAvailable: string;
  pendingInvestmentCashAllocatedAsBridge: string;
  estimatedNetCashNeed: string;
  latestLfts11Price: string | null;
  suggestedLfts11Qty: number;
  estimatedSettlementDate: string | null;
  linkedTradeId: string | null;
  status: string;
  lastEstimatedAt: Date;
  finalConfirmedAt: Date | null;
};

// Compute and upsert the liquidity plan for a single redemption request.
// Safe to call repeatedly; identical inputs produce identical output (no
// material change → row is still upserted but lastEstimatedAt advances).
export const refreshLiquidityPlan = async (
  productId: string,
  redemptionRequestId: string,
  actor = "system",
): Promise<LiquidityPlanRow> => {
  return await db.transaction(async (tx) => {
    await lockProduct(tx, productId);

    const [rr] = await tx
      .select()
      .from(redemptionRequests)
      .where(
        and(
          eq(redemptionRequests.id, redemptionRequestId),
          eq(redemptionRequests.productId, productId),
        ),
      )
      .limit(1);
    if (!rr) {
      throw new LiquidityPlanningError(
        "redemption_request_not_found",
        `redemption request ${redemptionRequestId} not found`,
        404,
      );
    }

    const cash = await getCashDecomposition(productId);
    const latestCota = await getLatestOfficialCota(productId, tx);
    const latestPrice = await getLatestLfts11Price(tx);
    const expectedPayment =
      rr.paymentBusinessDate ??
      (await nextBusinessDay(rr.cotizationBusinessDate, tx));

    // Look up existing plan to get its id (so we can sum bridge correctly).
    const [existing] = await tx
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.redemptionRequestId, redemptionRequestId))
      .limit(1);

    const planId = existing?.id;
    const bridgeForPlan = planId ? await sumBridgeForPlan(tx, planId) : "0";

    // Check if there's already a payable (i.e., cotized).
    const [pay] = await tx
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.redemptionRequestId, redemptionRequestId))
      .limit(1);

    const estimatedBrl =
      pay?.brlAmount ??
      (latestCota
        ? mulUnitsByCota(rr.unitsRequested, latestCota)
        : null);
    const finalBrl = pay?.brlAmount ?? null;

    const estimatedCents = estimatedBrl ? toCents(estimatedBrl) : 0n;
    // freeOperationalCash already INCLUDES bridge allocations for this product
    // (it = caixaFisico − aporte_pendente_disponivel = caixaFisico − pending + bridged_total).
    // Subtracting bridgeForPlan again would double-count this plan's bridge.
    const freeCashCents = toCents(cash.freeOperationalCash);
    const netNeedCents = estimatedCents - freeCashCents;
    const netNeed = fromCents(netNeedCents);

    let suggestedQty = 0;
    let status:
      | "no_sale_needed"
      | "sale_suggested"
      | "sale_registered"
      | "cash_settled"
      | "shortfall"
      | "final_amount_confirmed" = "sale_suggested";
    let estimatedSettlementDate: string | null = null;

    if (netNeedCents <= 0n) {
      status = "no_sale_needed";
      suggestedQty = 0;
    } else if (latestPrice) {
      suggestedQty = ceilEtfQty(netNeedCents, latestPrice);
      status = "sale_suggested";
      try {
        estimatedSettlementDate = await nextBusinessDay(todayInBrasilia(), tx);
      } catch {
        estimatedSettlementDate = null;
      }
    } else {
      // No price available → cannot suggest sale qty → shortfall surfaced.
      status = "shortfall";
      suggestedQty = 0;
    }

    // Preserve operator-driven status overrides:
    //   - sale_registered (a trade was linked) — stays sale_registered until cash_settled.
    //   - cash_settled — stays cash_settled.
    //   - final_amount_confirmed — stays once payable exists.
    if (pay) {
      status = "final_amount_confirmed";
    } else if (existing?.status === "sale_registered" && existing.linkedTradeId) {
      status = "sale_registered";
      suggestedQty = existing.suggestedLfts11Qty;
    } else if (existing?.status === "cash_settled") {
      status = "cash_settled";
    }

    const baseValues = {
      productId,
      redemptionRequestId,
      fxPartnerUserId: rr.fxPartnerUserId,
      unitsBlocked: rr.unitsRequested,
      requestBusinessDate: rr.requestBusinessDate,
      cotizationBusinessDate: rr.cotizationBusinessDate,
      expectedPaymentBusinessDate: expectedPayment,
      latestOfficialCota: latestCota,
      estimatedBrlAmount: estimatedBrl,
      finalBrlAmount: finalBrl,
      freeOperationalCashSnapshot: cash.freeOperationalCash,
      pendingInvestmentCashAvailable: cash.aportePendenteDisponivel,
      pendingInvestmentCashAllocatedAsBridge: bridgeForPlan,
      estimatedNetCashNeed: netNeed,
      latestLfts11Price: latestPrice,
      suggestedLfts11Qty: suggestedQty,
      estimatedSettlementDate,
      status,
      lastEstimatedAt: new Date(),
      finalConfirmedAt: pay ? new Date() : null,
      updatedAt: new Date(),
    };

    let row: typeof liquidityPlans.$inferSelect;
    if (existing) {
      const [updated] = await tx
        .update(liquidityPlans)
        .set(baseValues)
        .where(eq(liquidityPlans.id, existing.id))
        .returning();
      row = updated!;
    } else {
      const [inserted] = await tx
        .insert(liquidityPlans)
        .values(baseValues)
        .returning();
      row = inserted!;
    }

    await tx.insert(auditEvents).values({
      actor,
      entityType: "liquidity_plan",
      entityId: row.id,
      action: existing ? "liquidity_plan.refreshed" : "liquidity_plan.created",
      before: existing ?? null,
      after: row,
      reason: null,
    });

    return row as LiquidityPlanRow;
  });
};

// Allocate pending-investment cash as a bridge to a redemption.
export const allocateBridge = async (input: {
  planId: string;
  investmentRequestId: string;
  amountBrl: string;
  reason?: string;
  clientSubmissionId: string;
  operatorRole: string;
  operatorActor: string;
}): Promise<{
  allocation: typeof liquidityBridgeAllocations.$inferSelect;
  duplicate: boolean;
}> => {
  if (input.operatorRole !== "admin") {
    throw new LiquidityPlanningError(
      "forbidden_role",
      "only admin operators can allocate liquidity bridge",
      403,
    );
  }
  const amountCents = toCents(input.amountBrl);
  if (amountCents <= 0n) {
    throw new LiquidityPlanningError("invalid_amount", "amount must be positive");
  }

  return await db.transaction(async (tx) => {
    const [plan] = await tx
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.id, input.planId))
      .limit(1);
    if (!plan) {
      throw new LiquidityPlanningError(
        "plan_not_found",
        `liquidity plan ${input.planId} not found`,
        404,
      );
    }

    // Acquire the product lock BEFORE checking the redemption status, then
    // re-read the status under the lock. Otherwise a concurrent cancellation
    // can commit between our status read and our insert, leaving a stale
    // 'planned' bridge against a cancelled redemption (TOCTOU).
    await lockProduct(tx, plan.productId);

    const [rrForPlan] = await tx
      .select({ status: redemptionRequests.status })
      .from(redemptionRequests)
      .where(eq(redemptionRequests.id, plan.redemptionRequestId))
      .limit(1);
    if (
      !rrForPlan ||
      rrForPlan.status === "cancelled" ||
      rrForPlan.status === "paid" ||
      rrForPlan.status === "reconciled"
    ) {
      throw new LiquidityPlanningError(
        "redemption_not_active",
        `cannot bridge to a redemption in status ${rrForPlan?.status ?? "missing"}`,
      );
    }

    // Idempotency via clientSubmissionId stored in reason field plus check.
    const existing = await tx
      .select()
      .from(liquidityBridgeAllocations)
      .where(
        and(
          eq(liquidityBridgeAllocations.liquidityPlanId, input.planId),
          eq(liquidityBridgeAllocations.investmentRequestId, input.investmentRequestId),
          sql`${liquidityBridgeAllocations.createdBy} = ${input.operatorActor}`,
          sql`(${liquidityBridgeAllocations.reason} LIKE ${"%submission:" + input.clientSubmissionId + "%"})`,
        ),
      )
      .limit(1);
    if (existing[0]) {
      return { allocation: existing[0], duplicate: true };
    }

    // Re-read remaining bridgeable inside tx.
    const [inv] = await tx
      .select()
      .from(investmentRequests)
      .where(
        and(
          eq(investmentRequests.id, input.investmentRequestId),
          eq(investmentRequests.productId, plan.productId),
        ),
      )
      .limit(1);
    if (!inv) {
      throw new LiquidityPlanningError(
        "investment_request_not_found",
        "pending investment not found for this product",
        404,
      );
    }
    if (inv.status !== "pending_cotization") {
      throw new LiquidityPlanningError(
        "investment_not_pending",
        "selected investment is no longer pending; cannot be used as bridge",
      );
    }
    const allocs = await tx
      .select({
        s: sql<string>`COALESCE(SUM(${liquidityBridgeAllocations.amountBrl}), 0)::text`,
      })
      .from(liquidityBridgeAllocations)
      .where(
        and(
          eq(liquidityBridgeAllocations.investmentRequestId, input.investmentRequestId),
          sql`${liquidityBridgeAllocations.status} IN ('planned','used')`,
        ),
      );
    const remainingCents = toCents(inv.brlAmount) - toCents(allocs[0]?.s ?? "0");
    if (amountCents > remainingCents) {
      throw new LiquidityPlanningError(
        "bridge_exceeds_available",
        `requested ${input.amountBrl} exceeds remaining bridgeable ${fromCents(remainingCents)}`,
      );
    }

    const reasonText = `${input.reason ?? ""}${input.reason ? " · " : ""}submission:${input.clientSubmissionId}`;
    const [row] = await tx
      .insert(liquidityBridgeAllocations)
      .values({
        productId: plan.productId,
        liquidityPlanId: input.planId,
        investmentRequestId: input.investmentRequestId,
        redemptionRequestId: plan.redemptionRequestId,
        amountBrl: fromCents(amountCents),
        status: "planned",
        createdBy: input.operatorActor,
        reason: reasonText,
      })
      .returning();

    await tx.insert(auditEvents).values({
      actor: input.operatorActor,
      entityType: "liquidity_bridge_allocation",
      entityId: row!.id,
      action: "bridge.allocated",
      before: null,
      after: row,
      reason: input.reason ?? null,
    });

    return { allocation: row!, duplicate: false };
  }).then(async (out) => {
    // Refresh plan to reflect new bridge.
    await refreshLiquidityPlan(
      out.allocation.productId,
      out.allocation.redemptionRequestId,
      input.operatorActor,
    );
    return out;
  });
};

export const releaseBridge = async (input: {
  allocationId: string;
  clientSubmissionId: string;
  reason?: string;
  operatorRole: string;
  operatorActor: string;
}): Promise<{
  allocation: typeof liquidityBridgeAllocations.$inferSelect;
  duplicate: boolean;
}> => {
  if (input.operatorRole !== "admin") {
    throw new LiquidityPlanningError("forbidden_role", "admin only", 403);
  }
  if (!input.clientSubmissionId) {
    throw new LiquidityPlanningError(
      "missing_required_field",
      "clientSubmissionId is required",
    );
  }
  const releaseMarker = `release-submission:${input.clientSubmissionId}`;
  const result = await db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(liquidityBridgeAllocations)
      .where(eq(liquidityBridgeAllocations.id, input.allocationId))
      .limit(1);
    if (!a) {
      throw new LiquidityPlanningError("allocation_not_found", "not found", 404);
    }

    // Idempotent replay: if this exact clientSubmissionId already released it,
    // return the prior state — no new audit row, no second refresh.
    if (
      a.status === "released" &&
      typeof a.reason === "string" &&
      a.reason.includes(releaseMarker)
    ) {
      return { allocation: a, duplicate: true as const };
    }

    if (a.status !== "planned" && a.status !== "used") {
      throw new LiquidityPlanningError(
        "invalid_state",
        `cannot release allocation in status ${a.status}`,
      );
    }
    await lockProduct(tx, a.productId);
    const [updated] = await tx
      .update(liquidityBridgeAllocations)
      .set({
        status: "released",
        reason: `${a.reason ?? ""} | released: ${input.reason ?? ""} · ${releaseMarker}`,
      })
      .where(eq(liquidityBridgeAllocations.id, a.id))
      .returning();
    await tx.insert(auditEvents).values({
      actor: input.operatorActor,
      entityType: "liquidity_bridge_allocation",
      entityId: a.id,
      action: "bridge.released",
      before: a,
      after: updated,
      reason: input.reason ?? null,
    });
    return { allocation: updated!, duplicate: false as const };
  });
  if (!result.duplicate) {
    await refreshLiquidityPlan(
      result.allocation.productId,
      result.allocation.redemptionRequestId,
      input.operatorActor,
    );
  }
  return result;
};

export const linkSaleTrade = async (input: {
  planId: string;
  tradeId: string;
  operatorRole: string;
  operatorActor: string;
}): Promise<typeof liquidityPlans.$inferSelect> => {
  if (input.operatorRole !== "admin") {
    throw new LiquidityPlanningError("forbidden_role", "admin only", 403);
  }
  return await db.transaction(async (tx) => {
    const [plan] = await tx
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.id, input.planId))
      .limit(1);
    if (!plan) throw new LiquidityPlanningError("plan_not_found", "not found", 404);
    await lockProduct(tx, plan.productId);

    // -------------------------------------------------------------------------
    // Trade eligibility guard — all checks run BEFORE any write.
    // Values are read from the DB; client-supplied tradeId is only used as a
    // lookup key. No client attribute (side, ticker, productId) is trusted.
    // -------------------------------------------------------------------------
    const [tradeRow] = await tx
      .select({
        id: trades.id,
        productId: trades.productId,
        side: trades.side,
        ticker: assets.ticker,
        tradeBusinessDate: trades.tradeBusinessDate,
      })
      .from(trades)
      .innerJoin(assets, eq(trades.assetId, assets.id))
      .where(eq(trades.id, input.tradeId))
      .limit(1);

    if (!tradeRow) {
      throw new LiquidityPlanningError("trade_not_found", "trade not found", 404);
    }

    // Product guard: trade must belong to the same product as the plan AND
    // to the configured BREY_PRODUCT_ID.
    const configured = getConfiguredProductId();
    if (tradeRow.productId !== plan.productId || tradeRow.productId !== configured) {
      throw new LiquidityPlanningError("product_access_denied", "product_access_denied", 403);
    }

    // The trade must be a sell operation.
    if (tradeRow.side !== "sell") {
      throw new LiquidityPlanningError(
        "trade_not_eligible_for_liquidity_plan",
        "trade must be a sell operation",
        400,
      );
    }

    // Ticker must be LFTS11 — the only asset managed by the liquidity engine.
    if (tradeRow.ticker !== "LFTS11") {
      throw new LiquidityPlanningError(
        "trade_not_eligible_for_liquidity_plan",
        "trade asset is not LFTS11",
        400,
      );
    }

    // Trade date must not exceed the plan's expected payment business date.
    if (tradeRow.tradeBusinessDate > plan.expectedPaymentBusinessDate) {
      throw new LiquidityPlanningError(
        "trade_not_eligible_for_liquidity_plan",
        "trade date is after the plan's expected payment date",
        400,
      );
    }

    // Plan must not already be linked to a DIFFERENT trade.
    if (plan.linkedTradeId !== null && plan.linkedTradeId !== input.tradeId) {
      throw new LiquidityPlanningError(
        "trade_not_eligible_for_liquidity_plan",
        "plan already has a different trade linked",
        409,
      );
    }

    // Cross-plan guard: this trade must not be linked to any OTHER plan.
    // Excludes the current plan so retry (same plan + same trade) stays idempotent.
    const [conflictingPlan] = await tx
      .select({ id: liquidityPlans.id })
      .from(liquidityPlans)
      .where(
        and(
          eq(liquidityPlans.linkedTradeId, input.tradeId),
          ne(liquidityPlans.id, input.planId),
        ),
      )
      .limit(1);
    if (conflictingPlan) {
      throw new LiquidityPlanningError(
        "trade_not_eligible_for_liquidity_plan",
        "trade is already linked to another plan",
        409,
      );
    }
    // -------------------------------------------------------------------------

    // The unique index on linked_trade_id is the definitive concurrency guard.
    // If two concurrent requests slip past the SELECT above simultaneously,
    // exactly one UPDATE will succeed; the other will receive a PostgreSQL
    // unique-violation (code 23505) which we convert to a friendly 409.
    let updated: typeof liquidityPlans.$inferSelect;
    try {
      const [row] = await tx
        .update(liquidityPlans)
        .set({
          linkedTradeId: input.tradeId,
          status: "sale_registered",
          updatedAt: new Date(),
        })
        .where(eq(liquidityPlans.id, plan.id))
        .returning();
      updated = row!;
    } catch (err: unknown) {
      if (
        err !== null &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code: string }).code === "23505"
      ) {
        throw new LiquidityPlanningError(
          "trade_not_eligible_for_liquidity_plan",
          "trade is already linked to another plan",
          409,
        );
      }
      throw err;
    }
    await tx.insert(auditEvents).values({
      actor: input.operatorActor,
      entityType: "liquidity_plan",
      entityId: plan.id,
      action: "liquidity_plan.trade_linked",
      before: plan,
      after: updated,
      reason: null,
    });
    return updated!;
  });
};

// Hook called from closing engine right after redemption_payables is inserted.
// Flips any bridge allocations on this redemption's plan from 'planned' to
// 'used', then locks the finalBrlAmount on the plan.
export const onPayableCreatedFromClosing = async (
  tx: Tx,
  productId: string,
  redemptionRequestId: string,
  payableId: string,
  payableBrl: string,
): Promise<void> => {
  const [plan] = await tx
    .select()
    .from(liquidityPlans)
    .where(eq(liquidityPlans.redemptionRequestId, redemptionRequestId))
    .limit(1);
  if (plan) {
    // Flip bridge allocations planned → used and link to payable.
    await tx
      .update(liquidityBridgeAllocations)
      .set({ status: "used", redemptionPayableId: payableId })
      .where(
        and(
          eq(liquidityBridgeAllocations.liquidityPlanId, plan.id),
          eq(liquidityBridgeAllocations.status, "planned"),
        ),
      );
    // Lock the final amount.
    await tx
      .update(liquidityPlans)
      .set({
        finalBrlAmount: payableBrl,
        status: "final_amount_confirmed",
        finalConfirmedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(liquidityPlans.id, plan.id));
  } else {
    // No prior plan — create a final-confirmed one so the screens reflect it.
    const [rr] = await tx
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.id, redemptionRequestId))
      .limit(1);
    if (!rr) return;
    await tx.insert(liquidityPlans).values({
      productId,
      redemptionRequestId,
      fxPartnerUserId: rr.fxPartnerUserId,
      unitsBlocked: rr.unitsRequested,
      requestBusinessDate: rr.requestBusinessDate,
      cotizationBusinessDate: rr.cotizationBusinessDate,
      expectedPaymentBusinessDate: rr.paymentBusinessDate,
      latestOfficialCota: rr.cotaUsed,
      estimatedBrlAmount: payableBrl,
      finalBrlAmount: payableBrl,
      estimatedNetCashNeed: "0",
      status: "final_amount_confirmed",
      suggestedLfts11Qty: 0,
      finalConfirmedAt: new Date(),
    });
  }
};

// Release every still-active (planned|used) bridge allocation tied to a
// redemption that is being cancelled, inside the caller's transaction. This
// ensures cash-decomposition (which globally sums bridges in planned|used)
// no longer counts cancelled-redemption bridges, freeing the pending
// investment cash back into aportePendenteDisponivel for other plans.
//
// Each release writes an audit row matching the manual-release format.
export const releaseBridgesForCancelledRedemption = async (
  tx: Tx,
  redemptionRequestId: string,
  actor: string,
): Promise<number> => {
  const active = await tx
    .select()
    .from(liquidityBridgeAllocations)
    .where(
      and(
        eq(liquidityBridgeAllocations.redemptionRequestId, redemptionRequestId),
        sql`${liquidityBridgeAllocations.status} IN ('planned','used')`,
      ),
    );
  if (active.length === 0) return 0;
  for (const a of active) {
    const [updated] = await tx
      .update(liquidityBridgeAllocations)
      .set({
        status: "released",
        reason: `${a.reason ?? ""} | released: redemption cancelled · auto-release`,
      })
      .where(eq(liquidityBridgeAllocations.id, a.id))
      .returning();
    await tx.insert(auditEvents).values({
      actor,
      entityType: "liquidity_bridge_allocation",
      entityId: a.id,
      action: "bridge.released",
      before: a,
      after: updated ?? null,
      reason: "redemption cancelled",
    });
  }
  return active.length;
};

// Statuses for which a redemption_request is still relevant to liquidity
// planning (i.e. the operator still needs to think about cash for it).
// Excludes:
//   - 'cancelled' → operator cancelled pre-cotization; no cash impact.
//   - 'paid'      → already settled to FX Partner; cash already left.
//   - 'reconciled'→ terminal, post-settlement; no remaining cash need.
// Included (active): 'received', 'blocked', 'cotized', 'payable_created'.
// We compute this list defensively at read-time so stale liquidity_plans
// rows for cancelled/settled redemptions never leak into the UI, even if
// they were created while the redemption was still active.
const ACTIVE_REDEMPTION_STATUSES_SQL = sql`(
  'received', 'blocked', 'cotized', 'payable_created'
)`;

// List all liquidity plans for a product, hiding plans whose underlying
// redemption_request is no longer relevant to liquidity (cancelled, paid,
// reconciled). INNER JOIN guarantees we never surface an orphan plan.
export const listLiquidityPlans = async (
  productId: string,
): Promise<LiquidityPlanRow[]> => {
  const rows = await db
    .select({ p: liquidityPlans })
    .from(liquidityPlans)
    .innerJoin(
      redemptionRequests,
      eq(redemptionRequests.id, liquidityPlans.redemptionRequestId),
    )
    .where(
      and(
        eq(liquidityPlans.productId, productId),
        sql`${redemptionRequests.status} IN ${ACTIVE_REDEMPTION_STATUSES_SQL}`,
      ),
    )
    .orderBy(desc(liquidityPlans.expectedPaymentBusinessDate));
  return rows.map((r) => r.p) as LiquidityPlanRow[];
};

export const getLiquidityPlan = async (
  id: string,
): Promise<{
  plan: LiquidityPlanRow;
  bridgeAllocations: (typeof liquidityBridgeAllocations.$inferSelect)[];
  payable: { id: string; status: string; brlAmount: string } | null;
  payout: { id: string; status: string } | null;
} | null> => {
  const [plan] = await db
    .select()
    .from(liquidityPlans)
    .where(eq(liquidityPlans.id, id))
    .limit(1);
  if (!plan) return null;
  // Defensive filter: if the underlying redemption was cancelled (or already
  // settled), the plan is stale and must not surface in the operator UI.
  const [rr] = await db
    .select({ status: redemptionRequests.status })
    .from(redemptionRequests)
    .where(eq(redemptionRequests.id, plan.redemptionRequestId))
    .limit(1);
  if (
    !rr ||
    rr.status === "cancelled" ||
    rr.status === "paid" ||
    rr.status === "reconciled"
  ) {
    return null;
  }
  const allocs = await db
    .select()
    .from(liquidityBridgeAllocations)
    .where(eq(liquidityBridgeAllocations.liquidityPlanId, id))
    .orderBy(desc(liquidityBridgeAllocations.createdAt));
  // Phase 4 QA: enrich with linked redemption_payable + fx-partner_payout
  // (only present once the cotization closing has created them).
  const [payable] = await db
    .select({
      id: redemptionPayables.id,
      status: redemptionPayables.status,
      brlAmount: redemptionPayables.brlAmount,
    })
    .from(redemptionPayables)
    .where(eq(redemptionPayables.redemptionRequestId, plan.redemptionRequestId))
    .limit(1);
  let payout: { id: string; status: string } | null = null;
  if (payable) {
    const [po] = await db
      .select({ id: fxPartnerPayouts.id, status: fxPartnerPayouts.status })
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.redemptionPayableId, payable.id))
      .limit(1);
    if (po) payout = po;
  }
  return {
    plan: plan as LiquidityPlanRow,
    bridgeAllocations: allocs,
    payable: payable ?? null,
    payout,
  };
};

// Auto-create or refresh plans for every redemption that is not yet
// reconciled/cancelled. Called by GET /liquidity-plans so the list is
// always up-to-date with current cash decomposition and latest price.
export const refreshAllOpenPlans = async (
  productId: string,
  actor = "system",
): Promise<number> => {
  const rrs = await db
    .select()
    .from(redemptionRequests)
    .where(
      and(
        eq(redemptionRequests.productId, productId),
        sql`${redemptionRequests.status} NOT IN ('paid','reconciled','cancelled')`,
      ),
    );
  let count = 0;
  for (const rr of rrs) {
    await refreshLiquidityPlan(productId, rr.id, actor).catch(() => {
      /* skip */
    });
    count++;
  }
  return count;
};
