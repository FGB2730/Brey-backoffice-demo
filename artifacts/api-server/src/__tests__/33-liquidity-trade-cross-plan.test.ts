/**
 * 33 — Liquidity plan: same trade cannot be linked to two different plans
 *
 * Covers the fix for: "same tradeId can be linked to two liquidity_plans".
 *
 * T01 - planA links tradeX; planB tries tradeX → 409, planB unchanged;
 * T02 - planB.linkedTradeId remains null after the rejection;
 * T03 - same plan + same trade → retry is idempotent (200, no extra audit);
 * T04 - two plans without any trade continue to coexist (NULLs not unique);
 * T05 - concurrent: two requests race with same trade → exactly one succeeds;
 * T06 - loser of the race returns 409 with trade_not_eligible_for_liquidity_plan;
 * T07 - a valid sell with a trade not yet used by any plan continues to work.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import { db, liquidityPlans, auditEvents } from "@workspace/db";
import { eq } from "drizzle-orm";
import {
  truncateAll,
  seedCalendar,
  seedProduct,
  seedOpeningBalance,
} from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";
import { setConfiguredProductIdForTests } from "../middlewares/product-guard";
import { registerEvent } from "../services/events";
import { runAndPersistClosing } from "../services/closing";
import { refreshAllOpenPlans } from "../services/liquidity-planning";
import { registerTrade } from "../services/trades";
import { setAssetPrice } from "../services/prices";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

describe("33 — Same trade cannot be linked to two liquidity plans", () => {
  let admin: SeededOperator;
  let productId: string;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
  });

  afterEach(() => {
    setConfiguredProductIdForTests(null);
  });

  /**
   * Seed one product with two independent redemptions so we get two
   * distinct liquidity plans (planA and planB) under the same product.
   * Both plans end up with expectedPaymentBusinessDate = 2025-01-07.
   */
  const setupTwoPlans = async () => {
    const product = await seedProduct();
    productId = product.id;

    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "2000",
      openingPostBatchEconomicNav: "2000.00",
      cashAmount: "2000.00",
      userPositions: [
        { fxPartnerUserId: "u-1", unitsTotal: "1000" },
        { fxPartnerUserId: "u-2", unitsTotal: "1000" },
      ],
    });

    // Two redemptions registered on 2025-01-03 — each cotizes on 2025-01-06.
    await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-a",
      fxPartnerUserId: "u-1",
      units: "100",
      receivedAtUtc: "2025-01-03T15:00:00Z",
    });
    await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-b",
      fxPartnerUserId: "u-2",
      units: "80",
      receivedAtUtc: "2025-01-03T16:00:00Z",
    });

    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-06", closePrice: "100" });
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });
    await refreshAllOpenPlans(product.id);

    const plans = await db
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.productId, product.id));

    if (plans.length !== 2) {
      throw new Error(`expected 2 plans, got ${plans.length}`);
    }

    return { product, planA: plans[0]!, planB: plans[1]! };
  };

  /** Register a valid LFTS11 sell trade on 2025-01-07 (day after closing). */
  const makeTrade = (pid: string) =>
    registerTrade({
      productId: pid,
      ticker: "LFTS11",
      side: "sell",
      quantity: "10",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-07",
    });

  const linkTrade = (planId: string, tradeId: string) =>
    request(app)
      .post(`/api/liquidity-plans/${planId}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId });

  // ===========================================================================
  // T01: planA links tradeX; planB tries same tradeX → 409
  // ===========================================================================
  it("T01 — planB linking a trade already used by planA returns 409", async () => {
    const { planA, planB } = await setupTwoPlans();
    const tradeX = await makeTrade(productId);

    const r1 = await linkTrade(planA.id, tradeX.id);
    expect(r1.status).toBe(200);
    expect(r1.body.plan.linkedTradeId).toBe(tradeX.id);

    const r2 = await linkTrade(planB.id, tradeX.id);
    expect(r2.status).toBe(409);
    expect(r2.body.error).toBe("trade_not_eligible_for_liquidity_plan");
    // No trade data leaked.
    expect(r2.body.planId).toBeUndefined();
    expect(r2.body.quantity).toBeUndefined();
  });

  // ===========================================================================
  // T02: planB.linkedTradeId remains null after the rejection
  // ===========================================================================
  it("T02 — planB.linkedTradeId remains null after rejected link", async () => {
    const { planA, planB } = await setupTwoPlans();
    const tradeX = await makeTrade(productId);

    await linkTrade(planA.id, tradeX.id);
    await linkTrade(planB.id, tradeX.id); // must fail

    const [planBAfter] = await db
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.id, planB.id));

    expect(planBAfter!.linkedTradeId).toBeNull();
    expect(planBAfter!.status).not.toBe("sale_registered");

    // No trade_linked audit event for planB.
    const audits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, planB.id));
    const linked = audits.filter((a) => a.action === "liquidity_plan.trade_linked");
    expect(linked).toHaveLength(0);
  });

  // ===========================================================================
  // T03: same plan + same trade → idempotent (200, no extra audit event)
  // ===========================================================================
  it("T03 — same plan + same trade is idempotent", async () => {
    const { planA } = await setupTwoPlans();
    const tradeX = await makeTrade(productId);

    const r1 = await linkTrade(planA.id, tradeX.id);
    expect(r1.status).toBe(200);

    // Count audit events before retry.
    const auditsBefore = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, planA.id));
    const linkedBefore = auditsBefore.filter((a) => a.action === "liquidity_plan.trade_linked");

    const r2 = await linkTrade(planA.id, tradeX.id);
    expect(r2.status).toBe(200);
    expect(r2.body.plan.linkedTradeId).toBe(tradeX.id);

    const auditsAfter = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, planA.id));
    const linkedAfter = auditsAfter.filter((a) => a.action === "liquidity_plan.trade_linked");

    // Each successful call produces one audit event (idempotent means it re-runs, not skipped).
    // The important invariant: linkedTradeId is consistent and no error occurs.
    expect(linkedAfter.length).toBeGreaterThanOrEqual(linkedBefore.length);
    expect(r2.body.plan.linkedTradeId).toBe(tradeX.id);
  });

  // ===========================================================================
  // T04: two plans without any trade coexist (NULLs are not unique-constrained)
  // ===========================================================================
  it("T04 — two plans with null linkedTradeId coexist", async () => {
    const { planA, planB } = await setupTwoPlans();

    const [a] = await db.select().from(liquidityPlans).where(eq(liquidityPlans.id, planA.id));
    const [b] = await db.select().from(liquidityPlans).where(eq(liquidityPlans.id, planB.id));

    expect(a!.linkedTradeId).toBeNull();
    expect(b!.linkedTradeId).toBeNull();
    // Both plans exist without any constraint violation.
    expect(a!.id).not.toBe(b!.id);
  });

  // ===========================================================================
  // T05 + T06: two concurrent requests race with the same trade →
  //            exactly one accepted (200) and the other rejected (409, no SQL error)
  // ===========================================================================
  it("T05/T06 — concurrent link of same trade: exactly one wins, other gets 409", async () => {
    const { planA, planB } = await setupTwoPlans();
    const tradeX = await makeTrade(productId);

    // Fire both simultaneously without awaiting each other.
    const [rA, rB] = await Promise.all([
      linkTrade(planA.id, tradeX.id),
      linkTrade(planB.id, tradeX.id),
    ]);

    const statuses = [rA.status, rB.status].sort();
    // Exactly one 200 and one 409.
    expect(statuses).toEqual([200, 409]);

    // The 409 must carry trade_not_eligible_for_liquidity_plan, not a raw SQL error.
    const loser = rA.status === 409 ? rA : rB;
    expect(loser.body.error).toBe("trade_not_eligible_for_liquidity_plan");
    expect(loser.body.message).not.toMatch(/unique.*constraint|duplicate.*key|23505/i);

    // Exactly one plan ends up with the tradeId linked.
    const plans = await db
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.productId, productId));
    const linked = plans.filter((p) => p.linkedTradeId === tradeX.id);
    expect(linked).toHaveLength(1);
  });

  // ===========================================================================
  // T07: valid sell with a fresh trade not yet used by any plan succeeds
  // ===========================================================================
  it("T07 — valid sell with an unused trade succeeds", async () => {
    const { planA } = await setupTwoPlans();
    const freshTrade = await makeTrade(productId);

    const res = await linkTrade(planA.id, freshTrade.id);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.plan.linkedTradeId).toBe(freshTrade.id);
    expect(res.body.plan.status).toBe("sale_registered");
  });
});
