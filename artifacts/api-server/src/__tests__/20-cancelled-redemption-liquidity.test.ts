import { describe, it, expect, beforeEach } from "vitest";
import {
  db,
  redemptionRequests,
  redemptionPayables,
  fxPartnerPayouts,
  auditEvents,
  liquidityBridgeAllocations,
  investmentRequests,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import {
  listLiquidityPlans,
  getLiquidityPlan,
  refreshAllOpenPlans,
  allocateBridge,
  LiquidityPlanningError,
} from "../services/liquidity-planning";
import { getCashDecomposition } from "../services/cash-decomposition";
import app from "../app";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";

// Phase 4 QA: cancelled redemptions must vanish from Planejamento de Liquidez,
// remain in the Resgates list, never create payable/payout, and leave an
// audit trail. The cota/NAV math is not touched.

describe("cancelled redemptions are excluded from liquidity planning", () => {
  let admin: SeededOperator;
  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-01-31");
    admin = await seedOperator({ role: "admin" });
  });

  it("hides a cancelled redemption from list/get/refresh but keeps it in resgates with audit", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "5000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });

    // Two redemptions: one to keep, one to cancel.
    await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-keep",
      fxPartnerUserId: "u-1",
      units: "10",
      receivedAtUtc: "2025-01-03T15:00:00Z",
    });
    await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-cancel",
      fxPartnerUserId: "u-1",
      units: "100",
      receivedAtUtc: "2025-01-03T16:00:00Z",
    });

    // Both should produce active liquidity plans.
    await refreshAllOpenPlans(product.id);
    const beforePlans = await listLiquidityPlans(product.id);
    expect(beforePlans).toHaveLength(2);

    // Find each redemption by its units (the eventId column is the FK uuid
    // to fx_partner_events, not the external id we passed in).
    const allRR = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.productId, product.id));
    const toCancel = allRR.find((r) => Number(r.unitsRequested) === 100)!;
    const toKeep = allRR.find((r) => Number(r.unitsRequested) === 10)!;
    expect(toCancel).toBeDefined();
    expect(toKeep).toBeDefined();

    // 3) Cancel via the route (so audit log is exercised end-to-end).
    const res = await request(app)
      .post(`/api/redemption-requests/${toCancel.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id, reason: "qa: phase4 cancel test" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("cancelled");

    // 4) Refresh planning — must skip the cancelled one and not throw.
    await refreshAllOpenPlans(product.id);

    // 5) Liquidity-plans list no longer includes the cancelled redemption.
    const afterPlans = await listLiquidityPlans(product.id);
    expect(afterPlans).toHaveLength(1);
    expect(afterPlans[0]!.redemptionRequestId).toBe(toKeep.id);

    // 6) Direct getLiquidityPlan on the stale plan row also hides it.
    //    (The plan row itself is intentionally NOT deleted — we keep history.)
    const cancelledPlanRow = beforePlans.find(
      (p) => p.redemptionRequestId === toCancel.id,
    )!;
    expect(cancelledPlanRow).toBeDefined();
    const detail = await getLiquidityPlan(cancelledPlanRow.id);
    expect(detail).toBeNull();

    // 7) "Resgates estimados" feed (sum across surfaced plans) excludes the
    //    cancelled redemption — i.e. no surfaced plan references it.
    const surfacedRRIds = new Set(afterPlans.map((p) => p.redemptionRequestId));
    expect(surfacedRRIds.has(toCancel.id)).toBe(false);
    expect(surfacedRRIds.has(toKeep.id)).toBe(true);

    // 8) No payable / payout was ever created for the cancelled redemption.
    //    fx_partner_payouts.redemption_payable_id FKs the payable, so the
    //    correct check is: no payable → and (defensively) no payout joined
    //    via the payable id (here trivially empty since there is no payable).
    const payables = await db
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.redemptionRequestId, toCancel.id));
    expect(payables).toHaveLength(0);
    const payoutsViaPayable = payables.length
      ? await db
          .select()
          .from(fxPartnerPayouts)
          .where(eq(fxPartnerPayouts.redemptionPayableId, payables[0]!.id))
      : [];
    expect(payoutsViaPayable).toHaveLength(0);

    // 9) Resgates page (raw redemption_requests) still shows it as cancelled.
    const stillThere = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.id, toCancel.id));
    expect(stillThere).toHaveLength(1);
    expect(stillThere[0]!.status).toBe("cancelled");

    // 10) Audit log captured the cancellation.
    const audits = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, "redemption_request"),
          eq(auditEvents.entityId, toCancel.id),
        ),
      );
    const cancelAudit = audits.find(
      (a) => a.action === "redemption_request.cancelled",
    );
    expect(cancelAudit).toBeDefined();
    expect(cancelAudit!.actor).toBe(admin.email);
    expect(cancelAudit!.reason).toBe("qa: phase4 cancel test");
  });

  it(
    "auto-releases bridge allocations on cancel and blocks new bridges to a cancelled redemption",
    async () => {
      await truncateAll();
      await seedCalendar("2025-01-01", "2025-01-31");
      admin = await seedOperator({ role: "admin" });
      const product = await seedProduct();
      await seedOpeningBalance(product.id, {
        effectiveBusinessDate: "2025-01-02",
        openingUnitsOutstanding: "1000",
        openingPostBatchEconomicNav: "1000.00",
        cashAmount: "5000.00",
        userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
      });

      // One redemption we will cancel.
      await registerEvent({
        productId: product.id,
        kind: "redemption",
        externalEventId: "red-bridge",
        fxPartnerUserId: "u-1",
        units: "50",
        receivedAtUtc: "2025-01-03T15:00:00Z",
      });
      const [rr] = await db
        .select()
        .from(redemptionRequests)
        .where(eq(redemptionRequests.productId, product.id));
      expect(rr).toBeDefined();

      // One pending investment to act as the bridge source.
      await registerEvent({
        productId: product.id,
        kind: "investment",
        externalEventId: "inv-bridge",
        fxPartnerUserId: "u-2",
        brlAmount: "10000.00",
        receivedAtUtc: "2025-01-03T16:00:00Z",
      });
      const [inv] = await db
        .select()
        .from(investmentRequests)
        .where(eq(investmentRequests.productId, product.id));
      expect(inv).toBeDefined();

      await refreshAllOpenPlans(product.id);
      const planRows = await listLiquidityPlans(product.id);
      const planForRR = planRows.find((p) => p.redemptionRequestId === rr.id);
      expect(planForRR).toBeDefined();

      // Allocate a bridge from the pending investment to the redemption's plan.
      await allocateBridge({
        planId: planForRR!.id,
        investmentRequestId: inv.id,
        amountBrl: "2500.00",
        reason: "qa bridge",
        clientSubmissionId: "submission-bridge-1",
        operatorRole: "admin",
        operatorActor: "qa-tester",
      });

      const before = await getCashDecomposition(product.id);
      const beforeBridge = Number(
        (before as unknown as { aportePendenteUsadoComoPonte?: string })
          .aportePendenteUsadoComoPonte ?? "0",
      );
      // The allocation must be visible somewhere as planned|used.
      const beforeAllocs = await db
        .select()
        .from(liquidityBridgeAllocations)
        .where(eq(liquidityBridgeAllocations.redemptionRequestId, rr.id));
      expect(beforeAllocs).toHaveLength(1);
      expect(beforeAllocs[0]!.status).toBe("planned");

      // Cancel the redemption via the HTTP route.
      const cancelRes = await request(app)
        .post(`/api/redemption-requests/${rr.id}/cancel`)
        .set(admin.authHeader)
        .send({ productId: product.id, reason: "qa: bridge auto-release" });
      expect(cancelRes.status).toBe(200);

      // Bridge allocation must now be 'released'.
      const afterAllocs = await db
        .select()
        .from(liquidityBridgeAllocations)
        .where(eq(liquidityBridgeAllocations.redemptionRequestId, rr.id));
      expect(afterAllocs).toHaveLength(1);
      expect(afterAllocs[0]!.status).toBe("released");

      // Audit row for the auto-release exists.
      const releaseAudit = await db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.entityType, "liquidity_bridge_allocation"),
            eq(auditEvents.entityId, afterAllocs[0]!.id),
            eq(auditEvents.action, "bridge.released"),
          ),
        );
      expect(releaseAudit.length).toBeGreaterThan(0);
      expect(releaseAudit[0]!.reason).toBe("redemption cancelled");

      // Cash decomposition no longer counts the cancelled bridge.
      const after = await getCashDecomposition(product.id);
      const afterBridge = Number(
        (after as unknown as { aportePendenteUsadoComoPonte?: string })
          .aportePendenteUsadoComoPonte ?? "0",
      );
      // The 2500 we allocated must be gone from the "used as bridge" bucket.
      expect(beforeBridge - afterBridge).toBeGreaterThanOrEqual(2500 - 0.01);

      // New bridge attempts against the (now hidden) plan are rejected.
      await expect(
        allocateBridge({
          planId: planForRR!.id,
          investmentRequestId: inv.id,
          amountBrl: "100.00",
          reason: "qa bridge after cancel",
          clientSubmissionId: "submission-bridge-2",
          operatorRole: "admin",
          operatorActor: "qa-tester",
        }),
      ).rejects.toBeInstanceOf(LiquidityPlanningError);
    },
  );
});
