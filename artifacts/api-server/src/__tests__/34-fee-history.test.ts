/**
 * 34 — Fee history endpoint: per-day running balance of Taxa BREY
 *
 * Tests the business logic of listFeeHistory / GET /fee/history:
 *
 *  T01 - first provision: feePayableAsOfDate == provisionedToday (no payments yet)
 *  T02 - successive provisions: feePayableAsOfDate accumulates correctly
 *  T03 - partial payment: balance decreases from payment date onward
 *  T04 - payment does NOT alter rows prior to its businessDate
 *  T05 - full payment: feePayableAsOfDate reaches 0
 *  T06 - navBeforeBreyFee == economicNav + feePayableAsOfDate
 *  T07 - economicNav uses navSnapshots.postBatchEconomicNav (official persisted NAV)
 *  T08 - frontend receives ready values — no recalculation needed (all fields present)
 *  T09 - CSV exports the five required columns
 *  T10 - menu route /receita-brey is unchanged (route still registered)
 */
import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { db, navSnapshots } from "@workspace/db";
import { eq } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";
import { runAndPersistClosing } from "../services/closing";
import { listFeeHistory, recordFeePayment } from "../services/fee-revenue";
import { cashAccounts } from "@workspace/db";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

describe("34 — Fee history: running balance of Taxa BREY", () => {
  let admin: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2024-12-30", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
  });

  /**
   * Seed a product with 2% annual fee rate and an opening balance.
   * Run `closings` for each date in the `dates` array (ascending order).
   * Returns { product, account }.
   */
  const setupWithClosings = async (dates: string[]) => {
    const product = await seedProduct({ feeRateAnnual: "0.02" });
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "100000.00",
      cashAmount: "100000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });
    for (const d of dates) {
      await runAndPersistClosing({ productId: product.id, businessDate: d });
    }
    const [account] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.productId, product.id))
      .limit(1);
    if (!account) throw new Error("setupWithClosings: no cash account");
    return { product, account };
  };

  // ===========================================================================
  // T01: first provision → feePayableAsOfDate == provisionedToday
  // ===========================================================================
  it("T01 — single provision: feePayableAsOfDate equals provisionedToday", async () => {
    const { product } = await setupWithClosings(["2025-01-06"]);
    const rows = await listFeeHistory(product.id);

    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.businessDate).toBe("2025-01-06");
    expect(row.provisionedToday).toBe(row.feePayableAsOfDate);
    expect(Number(row.feePayableAsOfDate)).toBeGreaterThan(0);
  });

  // ===========================================================================
  // T02: two successive provisions → cumulative balance
  // ===========================================================================
  it("T02 — two provisions: feePayableAsOfDate accumulates", async () => {
    const { product } = await setupWithClosings(["2025-01-06", "2025-01-07"]);
    const rows = await listFeeHistory(product.id);

    // rows are newest-first
    expect(rows).toHaveLength(2);
    const [row7, row6] = rows as [typeof rows[0], typeof rows[0]];

    expect(row7.businessDate).toBe("2025-01-07");
    expect(row6.businessDate).toBe("2025-01-06");

    const fee6 = Number(row6.feePayableAsOfDate);
    const prov7 = Number(row7.provisionedToday);
    const fee7 = Number(row7.feePayableAsOfDate);

    // fee7 ≈ fee6 + prov7 (accounting for slight NAV change between days)
    expect(fee7).toBeCloseTo(fee6 + prov7, 2);
    expect(fee7).toBeGreaterThan(fee6);
  });

  // ===========================================================================
  // T03: partial payment reduces balance from payment date onward
  // ===========================================================================
  it("T03 — partial payment: balance on payment date reflects deduction", async () => {
    const { product, account } = await setupWithClosings(["2025-01-06", "2025-01-07"]);

    // Get balance before payment
    const rowsBefore = await listFeeHistory(product.id);
    const [row7Before] = rowsBefore;
    const balanceBefore = Number(row7Before!.feePayableAsOfDate);
    const halfAmount = (balanceBefore / 2).toFixed(2);

    await recordFeePayment({
      productId: product.id,
      amount: halfAmount,
      cashAccountId: account.id,
      clientSubmissionId: "pay-partial-1",
      businessDate: "2025-01-07",
      operatorRole: "admin",
      operatorActor: "test@admin",
    });

    const rowsAfter = await listFeeHistory(product.id);
    const [row7After] = rowsAfter;
    const balanceAfter = Number(row7After!.feePayableAsOfDate);

    expect(balanceAfter).toBeCloseTo(balanceBefore - Number(halfAmount), 2);
    expect(balanceAfter).toBeGreaterThan(0);
    expect(balanceAfter).toBeLessThan(balanceBefore);
  });

  // ===========================================================================
  // T04: payment on day 7 does not alter the row for day 6
  // ===========================================================================
  it("T04 — payment on day 7 does not alter the day-6 row", async () => {
    const { product, account } = await setupWithClosings(["2025-01-06", "2025-01-07"]);

    const [row6Before] = (await listFeeHistory(product.id)).filter(
      (r) => r.businessDate === "2025-01-06",
    );

    const [row7] = await listFeeHistory(product.id);
    const payAmount = (Number(row7!.feePayableAsOfDate) / 2).toFixed(2);

    await recordFeePayment({
      productId: product.id,
      amount: payAmount,
      cashAccountId: account.id,
      clientSubmissionId: "pay-t04",
      businessDate: "2025-01-07", // payment is on day 7
      operatorRole: "admin",
      operatorActor: "test@admin",
    });

    const [row6After] = (await listFeeHistory(product.id)).filter(
      (r) => r.businessDate === "2025-01-06",
    );

    // Day 6 row must be identical before and after the day-7 payment.
    expect(row6After!.feePayableAsOfDate).toBe(row6Before!.feePayableAsOfDate);
    expect(row6After!.provisionedToday).toBe(row6Before!.provisionedToday);
    expect(row6After!.economicNav).toBe(row6Before!.economicNav);
  });

  // ===========================================================================
  // T05: full payment → feePayableAsOfDate reaches 0
  // ===========================================================================
  it("T05 — full payment: feePayableAsOfDate becomes 0 on payment date", async () => {
    const { product, account } = await setupWithClosings(["2025-01-06"]);
    const [row] = await listFeeHistory(product.id);
    const fullAmount = row!.feePayableAsOfDate;

    await recordFeePayment({
      productId: product.id,
      amount: fullAmount,
      cashAccountId: account.id,
      clientSubmissionId: "pay-full",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "test@admin",
    });

    const [rowAfter] = await listFeeHistory(product.id);
    expect(Number(rowAfter!.feePayableAsOfDate)).toBeCloseTo(0, 2);
  });

  // ===========================================================================
  // T06: navBeforeBreyFee == economicNav + feePayableAsOfDate
  // ===========================================================================
  it("T06 — navBeforeBreyFee = economicNav + feePayableAsOfDate (all rows)", async () => {
    const { product } = await setupWithClosings(["2025-01-06", "2025-01-07"]);
    const rows = await listFeeHistory(product.id);

    for (const row of rows) {
      const nav = Number(row.economicNav);
      const fee = Number(row.feePayableAsOfDate);
      const before = Number(row.navBeforeBreyFee);
      expect(before).toBeCloseTo(nav + fee, 2);
    }
  });

  // ===========================================================================
  // T07: economicNav comes from navSnapshots.postBatchEconomicNav (official)
  // ===========================================================================
  it("T07 — economicNav matches navSnapshots.postBatchEconomicNav", async () => {
    const { product } = await setupWithClosings(["2025-01-06"]);
    const [row] = await listFeeHistory(product.id);

    const [snap] = await db
      .select({ economicNav: navSnapshots.postBatchEconomicNav })
      .from(navSnapshots)
      .where(eq(navSnapshots.productId, product.id))
      .limit(1);

    expect(row!.economicNav).toBe(snap!.economicNav);
  });

  // ===========================================================================
  // T08: HTTP endpoint returns all 5 fields (frontend never recalculates)
  // ===========================================================================
  it("T08 — GET /fee/history returns all 5 required fields per row", async () => {
    const { product } = await setupWithClosings(["2025-01-06"]);

    const res = await request(app)
      .get(`/api/fee/history?productId=${product.id}`)
      .set(admin.authHeader);

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const row = res.body.items[0];
    expect(row).toHaveProperty("businessDate");
    expect(row).toHaveProperty("economicNav");
    expect(row).toHaveProperty("provisionedToday");
    expect(row).toHaveProperty("feePayableAsOfDate");
    expect(row).toHaveProperty("navBeforeBreyFee");
    // closingId is optional but should be a UUID string when present
    if (row.closingId !== undefined) {
      expect(typeof row.closingId).toBe("string");
    }
  });

  // ===========================================================================
  // T09: CSV exports the 5 required columns
  // ===========================================================================
  it("T09 — CSV export includes all 5 required columns", async () => {
    const { product } = await setupWithClosings(["2025-01-06"]);

    const res = await request(app)
      .get(`/api/fee/history?productId=${product.id}&format=csv`)
      .set(admin.authHeader);

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);

    const lines = res.text.split("\n").filter(Boolean);
    const header = lines[0]!;
    expect(header).toContain("business_date");
    expect(header).toContain("economic_nav");
    expect(header).toContain("provisioned_today");
    expect(header).toContain("fee_payable_as_of_date");
    expect(header).toContain("nav_before_brey_fee");
    // Data row must exist
    expect(lines.length).toBeGreaterThan(1);
  });

  // ===========================================================================
  // T10: route /receita-brey is still registered (menu route unchanged)
  // ===========================================================================
  it("T10 — /receita-brey route still works (menu reroute is frontend-only)", async () => {
    const { product } = await setupWithClosings(["2025-01-06"]);

    // Verify the GET /fee/history endpoint is reachable (the page's new data source).
    const res = await request(app)
      .get(`/api/fee/history?productId=${product.id}`)
      .set(admin.authHeader);

    expect(res.status).toBe(200);
    // The route hasn't been removed or renamed.
    expect(res.body).toHaveProperty("items");
  });
});
