/**
 * 32 — Liquidity plan link-trade endpoint: trade eligibility guard
 *
 * Verifies that POST /liquidity-plans/:id/link-trade:
 *  T01 - rejects a trade from another product with 403 product_access_denied;
 *  T02 - rejects a buy operation (not sell) with 400 trade_not_eligible_for_liquidity_plan;
 *  T03 - rejects wrong ticker (not LFTS11) with 400 trade_not_eligible_for_liquidity_plan;
 *  T04 - rejects when plan already linked to a different trade with 409;
 *  T05 - returns 404 trade_not_found for a non-existent tradeId;
 *  T06 - accepts a valid LFTS11 sell from the correct product;
 *  T07 - admin cannot bypass the product guard;
 *  T08 - no financial table altered after any rejection;
 *  T09 - spoof: body's tradeId belongs to another product — blocked by DB productId check;
 *  T10 - rejects trade whose date exceeds plan's expectedPaymentBusinessDate.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import {
  db,
  liquidityPlans,
  liquidityBridgeAllocations,
  auditEvents,
} from "@workspace/db";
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
// Setup
// ---------------------------------------------------------------------------

describe("32 — Liquidity plan link-trade guard", () => {
  let admin: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    // Calendar must cover all dates used by trades and closings.
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
  });

  afterEach(() => {
    setConfiguredProductIdForTests(null);
  });

  // ---------------------------------------------------------------------------
  // Helper: seed a product with an opening balance + redemption event + closing
  // that creates a liquidity plan with expectedPaymentBusinessDate = 2025-01-07.
  // Pattern mirrors test 19 scene exactly.
  // ---------------------------------------------------------------------------
  const setupProductWithPlan = async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });
    // Redemption registered on 2025-01-03 → cotizes on 2025-01-06 closing.
    await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: `red-${Math.random().toString(36).slice(2)}`,
      fxPartnerUserId: "u-1",
      units: "100",
      receivedAtUtc: "2025-01-03T15:00:00Z",
    });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-06", closePrice: "100" });
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });
    await refreshAllOpenPlans(product.id);

    const [plan] = await db
      .select()
      .from(liquidityPlans)
      .where(eq(liquidityPlans.productId, product.id))
      .limit(1);
    if (!plan) throw new Error("setupProductWithPlan: plan not created");
    return { product, plan };
  };

  /**
   * Register a trade for the given product.
   * Default date is 2025-01-07 — the day after the closing (expectedPaymentBusinessDate).
   * 2025-01-06 is already closed so trades on that date would be rejected by the system.
   */
  const makeTrade = async (
    productId: string,
    opts?: { side?: "buy" | "sell"; ticker?: string; date?: string },
  ) =>
    registerTrade({
      productId,
      ticker: opts?.ticker ?? "LFTS11",
      side: opts?.side ?? "sell",
      quantity: "10",
      grossPrice: "100",
      tradeBusinessDate: opts?.date ?? "2025-01-07",
    });

  /** Snapshot plan + bridge + audit tables for a given planId. */
  const snapshot = async (planId: string) => ({
    plan: await db.select().from(liquidityPlans).where(eq(liquidityPlans.id, planId)),
    bridges: await db.select().from(liquidityBridgeAllocations).where(eq(liquidityBridgeAllocations.liquidityPlanId, planId)),
    tradeLinkedAudits: await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, planId))
      .then((rows) => rows.filter((r) => r.action === "liquidity_plan.trade_linked")),
  });

  // ===========================================================================
  // T01: trade from another product → 403 product_access_denied
  // ===========================================================================
  it("T01 — trade from another product returns 403", async () => {
    // planA belongs to productA (configured after seedProduct call).
    const { plan: planA, product: productA } = await setupProductWithPlan();

    // Seed productB — seedProduct changes the seam to productB.
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, { effectiveBusinessDate: "2025-01-02", cashAmount: "10000.00" });
    // tradeB belongs to productB.
    const tradeB = await makeTrade(productB.id);

    // Configured product is now productB. planA belongs to productA → route guard fires.
    // (The configured product is set by seedProduct to productB.)
    const res = await request(app)
      .post(`/api/liquidity-plans/${planA.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: tradeB.id });

    // planA.productId (productA) !== configured (productB) → 403 at route level.
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
    expect(res.body.quantity).toBeUndefined();
    expect(res.body.ticker).toBeUndefined();
  });

  // ===========================================================================
  // T02: buy trade (side !== "sell") → 400 trade_not_eligible_for_liquidity_plan
  // ===========================================================================
  it("T02 — buy trade rejected with trade_not_eligible_for_liquidity_plan", async () => {
    const { product, plan } = await setupProductWithPlan();
    const buyTrade = await makeTrade(product.id, { side: "buy" });

    const res = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: buyTrade.id });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("trade_not_eligible_for_liquidity_plan");
  });

  // ===========================================================================
  // T03: wrong ticker → 400 trade_not_eligible_for_liquidity_plan
  // ===========================================================================
  it("T03 — trade with wrong ticker rejected", async () => {
    const { product, plan } = await setupProductWithPlan();
    const wrongTicker = await makeTrade(product.id, { ticker: "BOVA11" });

    const res = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: wrongTicker.id });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("trade_not_eligible_for_liquidity_plan");
  });

  // ===========================================================================
  // T04: plan already linked to a different trade → 409
  // ===========================================================================
  it("T04 — plan already linked to a different trade returns 409", async () => {
    const { product, plan } = await setupProductWithPlan();
    const trade1 = await makeTrade(product.id);
    const trade2 = await makeTrade(product.id);

    // First link succeeds.
    const r1 = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: trade1.id });
    expect(r1.status).toBe(200);

    // Second link (different tradeId) must be rejected.
    const r2 = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: trade2.id });

    expect(r2.status).toBe(409);
    expect(r2.body.error).toBe("trade_not_eligible_for_liquidity_plan");
  });

  // ===========================================================================
  // T05: non-existent tradeId → 404 trade_not_found
  // ===========================================================================
  it("T05 — non-existent tradeId returns 404 trade_not_found", async () => {
    const { plan } = await setupProductWithPlan();

    const res = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: "00000000-0000-0000-0000-000000000000" });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("trade_not_found");
  });

  // ===========================================================================
  // T06: valid LFTS11 sell from correct product → 200 ok
  // ===========================================================================
  it("T06 — valid LFTS11 sell from correct product succeeds", async () => {
    const { product, plan } = await setupProductWithPlan();
    const trade = await makeTrade(product.id);

    const res = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: trade.id });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.plan.linkedTradeId).toBe(trade.id);
    expect(res.body.plan.status).toBe("sale_registered");
  });

  // ===========================================================================
  // T07: admin cannot bypass product guard
  // ===========================================================================
  it("T07 — admin cannot bypass product guard", async () => {
    const { plan: planA } = await setupProductWithPlan();

    // Seed productB — seam switches to B.
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, { effectiveBusinessDate: "2025-01-02", cashAmount: "10000.00" });
    const tradeB = await makeTrade(productB.id);

    // Configured = productB; planA.productId = productA → admin still gets 403.
    const res = await request(app)
      .post(`/api/liquidity-plans/${planA.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: tradeB.id });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });

  // ===========================================================================
  // T08: no financial table altered after rejection
  // ===========================================================================
  it("T08 — plan and audit tables unchanged after rejected link", async () => {
    const { product, plan } = await setupProductWithPlan();
    const before = await snapshot(plan.id);
    const planBefore = before.plan[0]!;

    // Attempt with a buy trade (→ 400).
    const buyTrade = await makeTrade(product.id, { side: "buy" });
    await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: buyTrade.id });

    const after = await snapshot(plan.id);
    const planAfter = after.plan[0]!;

    expect(planAfter.linkedTradeId).toBe(planBefore.linkedTradeId);
    expect(planAfter.status).toBe(planBefore.status);
    expect(planAfter.updatedAt.toISOString()).toBe(planBefore.updatedAt.toISOString());
    expect(after.tradeLinkedAudits).toHaveLength(0);
    expect(after.bridges).toHaveLength(before.bridges.length);
  });

  // ===========================================================================
  // T09: spoof — tradeId from productA submitted against planB (productB configured)
  //      The service must use DB productId, not any client-supplied attribute.
  // ===========================================================================
  it("T09 — spoof: tradeId from a different product is blocked via DB productId check", async () => {
    // planB belongs to productB (seam set by seedProduct).
    const { plan: planB, product: productB } = await setupProductWithPlan();
    const productBId = productB.id;

    // Create a separate product A so we can make a trade with productId=A.
    const productA = await seedProduct(); // seam switches to A
    await seedOpeningBalance(productA.id, { effectiveBusinessDate: "2025-01-02", cashAmount: "10000.00" });
    const tradeFromA = await makeTrade(productA.id);

    // Switch seam back to productB so the plan's product is "configured".
    setConfiguredProductIdForTests(productBId);

    // planB.productId = productB; tradeFromA.productId = productA.
    // Service guard: tradeFromA.productId (A) !== plan.productId (B) → 403.
    const res = await request(app)
      .post(`/api/liquidity-plans/${planB.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: tradeFromA.id });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
    expect(res.body.side).toBeUndefined();
    expect(res.body.quantity).toBeUndefined();
  });

  // ===========================================================================
  // T10: trade date > plan.expectedPaymentBusinessDate → 400
  // ===========================================================================
  it("T10 — trade date after plan expectedPaymentBusinessDate returns 400", async () => {
    const { product, plan } = await setupProductWithPlan();
    // expectedPaymentBusinessDate = 2025-01-07; use 2025-01-08 (later).
    const lateTrade = await makeTrade(product.id, { date: "2025-01-08" });

    const res = await request(app)
      .post(`/api/liquidity-plans/${plan.id}/link-trade`)
      .set(admin.authHeader)
      .send({ tradeId: lateTrade.id });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("trade_not_eligible_for_liquidity_plan");
  });
});
