import { describe, it, expect, beforeEach } from "vitest";
import {
  db,
  navSnapshots,
  cotaHistory,
  unitLedger,
  redemptionPayables,
  liquidityPlans,
  liquidityBridgeAllocations,
  investmentRequests,
  auditEvents,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent, registerEventWithSideEffects } from "../services/events";
import { runAndPersistClosing } from "../services/closing";
import {
  listLiquidityPlans,
  refreshAllOpenPlans,
  allocateBridge,
  releaseBridge,
  LiquidityPlanningError,
} from "../services/liquidity-planning";

// Build a scenario with: opening cota=1.00 / 1000 units owned by u-1,
// a redemption request 2025-01-03 for 100 units (cotizes 01-06), and a
// PENDING investment request from u-2 for R$500 (registered 01-06, cotizes
// 01-07, available as a bridge before 01-07's closing).
async function seedSceneWithPendingBridge() {
  const product = await seedProduct();
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-02",
    openingUnitsOutstanding: "1000",
    openingPostBatchEconomicNav: "1000.00",
    cashAmount: "1000.00",
    userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
  });
  await registerEvent({
    productId: product.id,
    kind: "redemption",
    externalEventId: "red-1",
    fxPartnerUserId: "u-1",
    units: "100",
    receivedAtUtc: "2025-01-03T15:00:00Z",
  });
  // Pending investment, NOT yet cotized.
  await registerEvent({
    productId: product.id,
    kind: "investment",
    externalEventId: "inv-1",
    fxPartnerUserId: "u-2",
    brlAmount: "500.00",
    receivedAtUtc: "2025-01-06T10:00:00Z",
  });
  // Cotize the redemption on 01-06 → payable created.
  await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });

  const [payable] = await db
    .select()
    .from(redemptionPayables)
    .where(eq(redemptionPayables.productId, product.id))
    .limit(1);
  const [inv] = await db
    .select()
    .from(investmentRequests)
    .where(eq(investmentRequests.productId, product.id))
    .limit(1);
  if (!payable || !inv) throw new Error("seed scene incomplete");
  await refreshAllOpenPlans(product.id);
  const plans = await listLiquidityPlans(product.id);
  if (plans.length !== 1) throw new Error(`expected 1 plan, got ${plans.length}`);
  return { product, payable, investment: inv, plan: plans[0]! };
}

const ADMIN = { operatorRole: "admin", operatorActor: "admin@test" };

async function snapshotInvariants(productId: string) {
  const snaps = await db.select().from(navSnapshots).where(eq(navSnapshots.productId, productId));
  const cota = await db.select().from(cotaHistory).where(eq(cotaHistory.productId, productId));
  const ledger = await db.select().from(unitLedger).where(eq(unitLedger.productId, productId));
  return { snaps, cota, ledger };
}

describe("19 — Liquidity planning + bridge allocations", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("1. payable creation auto-seeds a liquidity plan with estimated values", async () => {
    const { plan, payable } = await seedSceneWithPendingBridge();
    expect(plan.redemptionRequestId).toBe(payable.redemptionRequestId);
    // Final amount is locked from the payable.
    expect(plan.finalBrlAmount).toBe(payable.brlAmount);
    expect(Number(plan.unitsBlocked)).toBeGreaterThan(0);
    expect(plan.expectedPaymentBusinessDate).toBe("2025-01-07");
  });

  it("2. allocating a bridge from a pending investment reduces estimatedNetCashNeed", async () => {
    const { plan, investment } = await seedSceneWithPendingBridge();
    const needBefore = Number(plan.estimatedNetCashNeed);

    const r = await allocateBridge({
      planId: plan.id,
      investmentRequestId: investment.id,
      amountBrl: "50.00",
      clientSubmissionId: "br-1",
      ...ADMIN,
    });
    expect(r.duplicate).toBe(false);
    expect(r.allocation.status).toBe("planned");
    expect(Number(r.allocation.amountBrl)).toBeCloseTo(50, 2);

    const [updated] = await listLiquidityPlans(plan.productId);
    const needAfter = Number(updated!.estimatedNetCashNeed);
    expect(Number(updated!.pendingInvestmentCashAllocatedAsBridge)).toBeCloseTo(50, 2);
    // Bridge of 50 BRL reduces net need by exactly 50 (no double-counting).
    expect(needAfter - needBefore).toBeCloseTo(-50, 2);
  });

  it("3. bridge over remaining investment amount is rejected", async () => {
    const { plan, investment } = await seedSceneWithPendingBridge();
    await expect(
      allocateBridge({
        planId: plan.id,
        investmentRequestId: investment.id,
        amountBrl: "999999.00",
        clientSubmissionId: "br-over",
        ...ADMIN,
      }),
    ).rejects.toMatchObject({ code: "bridge_exceeds_available" });
  });

  it("4. duplicate clientSubmissionId is idempotent (allocation not duplicated)", async () => {
    const { plan, investment } = await seedSceneWithPendingBridge();
    const r1 = await allocateBridge({
      planId: plan.id,
      investmentRequestId: investment.id,
      amountBrl: "25.00",
      clientSubmissionId: "dup",
      ...ADMIN,
    });
    const r2 = await allocateBridge({
      planId: plan.id,
      investmentRequestId: investment.id,
      amountBrl: "25.00",
      clientSubmissionId: "dup",
      ...ADMIN,
    });
    expect(r1.duplicate).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.allocation.id).toBe(r1.allocation.id);

    const all = await db
      .select()
      .from(liquidityBridgeAllocations)
      .where(eq(liquidityBridgeAllocations.liquidityPlanId, plan.id));
    expect(all.length).toBe(1);
  });

  it("5. releasing a bridge frees the bridgeable amount again", async () => {
    const { plan, investment } = await seedSceneWithPendingBridge();
    const r = await allocateBridge({
      planId: plan.id,
      investmentRequestId: investment.id,
      amountBrl: "60.00",
      clientSubmissionId: "rel-1",
      ...ADMIN,
    });
    const rel = await releaseBridge({
      allocationId: r.allocation.id,
      clientSubmissionId: "rel-1-release",
      reason: "test",
      ...ADMIN,
    });
    expect(rel.duplicate).toBe(false);
    expect(rel.allocation.status).toBe("released");

    const [refreshed] = await listLiquidityPlans(plan.productId);
    expect(Number(refreshed!.pendingInvestmentCashAllocatedAsBridge)).toBe(0);
  });

  it("5b. duplicate releaseBridge submission is idempotent (no extra audit, state unchanged)", async () => {
    const { plan, investment, product } = await seedSceneWithPendingBridge();
    const alloc = await allocateBridge({
      planId: plan.id,
      investmentRequestId: investment.id,
      amountBrl: "40.00",
      clientSubmissionId: "rel-dup-alloc",
      ...ADMIN,
    });

    const r1 = await releaseBridge({
      allocationId: alloc.allocation.id,
      clientSubmissionId: "rel-dup",
      reason: "primeira tentativa",
      ...ADMIN,
    });
    expect(r1.duplicate).toBe(false);
    expect(r1.allocation.status).toBe("released");

    const auditsAfterFirst = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, "liquidity_bridge_allocation"),
          eq(auditEvents.entityId, alloc.allocation.id),
          eq(auditEvents.action, "bridge.released"),
        ),
      );
    expect(auditsAfterFirst.length).toBe(1);

    const allocAfterFirst = await db
      .select()
      .from(liquidityBridgeAllocations)
      .where(eq(liquidityBridgeAllocations.id, alloc.allocation.id));
    const planAfterFirst = await listLiquidityPlans(product.id);

    // Replay the same submission — must be a no-op.
    const r2 = await releaseBridge({
      allocationId: alloc.allocation.id,
      clientSubmissionId: "rel-dup",
      reason: "tentativa duplicada",
      ...ADMIN,
    });
    expect(r2.duplicate).toBe(true);
    expect(r2.allocation.id).toBe(r1.allocation.id);
    expect(r2.allocation.status).toBe("released");

    const auditsAfterReplay = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, "liquidity_bridge_allocation"),
          eq(auditEvents.entityId, alloc.allocation.id),
          eq(auditEvents.action, "bridge.released"),
        ),
      );
    expect(auditsAfterReplay.length).toBe(1);

    const allocAfterReplay = await db
      .select()
      .from(liquidityBridgeAllocations)
      .where(eq(liquidityBridgeAllocations.id, alloc.allocation.id));
    expect(allocAfterReplay).toEqual(allocAfterFirst);

    const planAfterReplay = await listLiquidityPlans(product.id);
    expect(planAfterReplay).toEqual(planAfterFirst);
  });

  it("6. non-admin role rejected (403) for allocate/release", async () => {
    const { plan, investment } = await seedSceneWithPendingBridge();
    await expect(
      allocateBridge({
        planId: plan.id,
        investmentRequestId: investment.id,
        amountBrl: "10.00",
        clientSubmissionId: "role-1",
        operatorRole: "operator",
        operatorActor: "op",
      }),
    ).rejects.toMatchObject({ code: "forbidden_role", httpStatus: 403 });
  });

  it("7. cota/NAV/units invariant across plan-refresh + allocate + release", async () => {
    const { product, plan, investment } = await seedSceneWithPendingBridge();
    const before = await snapshotInvariants(product.id);

    await refreshAllOpenPlans(product.id);
    const r = await allocateBridge({
      planId: plan.id,
      investmentRequestId: investment.id,
      amountBrl: "75.00",
      clientSubmissionId: "inv-1",
      ...ADMIN,
    });
    await releaseBridge({
      allocationId: r.allocation.id,
      clientSubmissionId: "inv-2",
      reason: "inv-2",
      ...ADMIN,
    });
    await refreshAllOpenPlans(product.id);

    const after = await snapshotInvariants(product.id);
    expect(after.snaps).toEqual(before.snaps);
    expect(after.cota).toEqual(before.cota);
    expect(after.ledger).toEqual(before.ledger);
  });

  it("8. plan persists exactly one row per redemption request (no duplicates on refresh)", async () => {
    const { product } = await seedSceneWithPendingBridge();
    await refreshAllOpenPlans(product.id);
    await refreshAllOpenPlans(product.id);
    await refreshAllOpenPlans(product.id);
    const rows = await db.select().from(liquidityPlans).where(eq(liquidityPlans.productId, product.id));
    expect(rows.length).toBe(1);
  });

  it("10. registerEventWithSideEffects auto-creates a liquidity plan for a blocked redemption (pre-cotization)", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-X", unitsTotal: "1000" }],
    });
    // Register a redemption — NO closing run yet.
    await registerEventWithSideEffects({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-pre",
      fxPartnerUserId: "u-X",
      units: "100",
      receivedAtUtc: "2025-01-03T15:00:00Z",
    });
    // Plan must exist immediately, before any closing has run.
    const plans = await listLiquidityPlans(product.id);
    expect(plans.length).toBe(1);
    expect(plans[0]!.fxPartnerUserId).toBe("u-X");
    expect(Number(plans[0]!.unitsBlocked)).toBe(100);
    expect(plans[0]!.cotizationBusinessDate).toBe("2025-01-06");
    expect(plans[0]!.expectedPaymentBusinessDate).toBe("2025-01-07");
    // No payable yet → finalBrlAmount null. estimatedBrlAmount may be null
    // when no cota_history snapshot exists yet (no closing has run).
    expect(plans[0]!.finalBrlAmount).toBeNull();
  });

  it("9. invalid amount rejected", async () => {
    const { plan, investment } = await seedSceneWithPendingBridge();
    await expect(
      allocateBridge({
        planId: plan.id,
        investmentRequestId: investment.id,
        amountBrl: "0",
        clientSubmissionId: "z-1",
        ...ADMIN,
      }),
    ).rejects.toBeInstanceOf(LiquidityPlanningError);
  });
});
