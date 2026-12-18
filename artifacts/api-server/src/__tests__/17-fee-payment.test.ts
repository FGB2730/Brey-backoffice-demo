import { describe, it, expect, beforeEach } from "vitest";
import {
  db,
  feeProvisions,
  feePayments,
  cashAccounts,
  cashMovements,
  navSnapshots,
  cotaHistory,
  dailyClosings,
  unitLedger,
  auditEvents,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { recordFeePayment, FeeRevenueError, getFeeSummary } from "../services/fee-revenue";
import { runAndPersistClosing } from "../services/closing";

// Seeds a product, opening balance, and runs one closing on 2025-01-06 so we
// have a fee_provisions row. Fee rate 2% annual keeps the provision tiny but
// non-zero so unpaid balance > 0.
async function seedSceneWithProvision() {
  const product = await seedProduct({ feeRateAnnual: "0.02" });
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-02",
    openingUnitsOutstanding: "1000",
    openingPostBatchEconomicNav: "1000.00",
    cashAmount: "1000.00",
    userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
  });
  await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });
  const [acct] = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, product.id))
    .limit(1);
  if (!acct) throw new Error("seed: no cash account");
  return { product, account: acct };
}

async function unpaid(productId: string): Promise<number> {
  const s = await getFeeSummary(productId);
  return Number(s.unpaidBalance);
}

describe("17 — Fee payment (Receita BREY / Taxa BREY)", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-30", "2025-01-31");
  });

  it("1. payment inserts exactly one cash_movements row with correct signed amount", async () => {
    const { product, account } = await seedSceneWithProvision();
    const before = await unpaid(product.id);
    const half = (before / 2).toFixed(2);

    const r = await recordFeePayment({
      productId: product.id,
      amount: half,
      cashAccountId: account.id,
      clientSubmissionId: "sub-1",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });

    const mvs = await db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.relatedEntityId, r.payment.id));
    expect(mvs.length).toBe(1);
    expect(mvs[0]!.amount).toBe(`-${half}`);
    expect(mvs[0]!.accountId).toBe(account.id);
    expect(mvs[0]!.relatedEntityType).toBe("fee_payment");
  });

  it("2. payment reduces unpaid balance by exactly the paid amount", async () => {
    const { product, account } = await seedSceneWithProvision();
    const before = await unpaid(product.id);
    const pay = (before / 3).toFixed(2);

    await recordFeePayment({
      productId: product.id,
      amount: pay,
      cashAccountId: account.id,
      clientSubmissionId: "sub-2",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });
    const after = await unpaid(product.id);
    expect((before - after).toFixed(2)).toBe(pay);
  });

  it("3. payment does not modify nav_snapshots / cota_history / daily_closings / unit_ledger", async () => {
    const { product, account } = await seedSceneWithProvision();

    const snapsBefore = await db.select().from(navSnapshots).where(eq(navSnapshots.productId, product.id));
    const cotaBefore = await db.select().from(cotaHistory).where(eq(cotaHistory.productId, product.id));
    const dcBefore = await db.select().from(dailyClosings).where(eq(dailyClosings.productId, product.id));
    const ulBefore = await db.select().from(unitLedger).where(eq(unitLedger.productId, product.id));

    await recordFeePayment({
      productId: product.id,
      amount: "0.01",
      cashAccountId: account.id,
      clientSubmissionId: "sub-3",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });

    const snapsAfter = await db.select().from(navSnapshots).where(eq(navSnapshots.productId, product.id));
    const cotaAfter = await db.select().from(cotaHistory).where(eq(cotaHistory.productId, product.id));
    const dcAfter = await db.select().from(dailyClosings).where(eq(dailyClosings.productId, product.id));
    const ulAfter = await db.select().from(unitLedger).where(eq(unitLedger.productId, product.id));

    expect(snapsAfter).toEqual(snapsBefore);
    expect(cotaAfter).toEqual(cotaBefore);
    expect(dcAfter).toEqual(dcBefore);
    expect(ulAfter).toEqual(ulBefore);
  });

  it("4. closing AFTER a payment keeps cota baseline (cota at D+1 unchanged by payment)", async () => {
    // Baseline: two closings with no payment in between.
    const baseline = await seedProduct({ feeRateAnnual: "0.02", externalId: "B-base" });
    await seedOpeningBalance(baseline.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });
    await runAndPersistClosing({ productId: baseline.id, businessDate: "2025-01-06" });
    await runAndPersistClosing({ productId: baseline.id, businessDate: "2025-01-07" });
    const [baseSnap] = await db
      .select()
      .from(navSnapshots)
      .where(and(eq(navSnapshots.productId, baseline.id), eq(navSnapshots.businessDate, "2025-01-07")));

    // Variant: same scenario, but pay 0.01 between the two closings.
    const variant = await seedProduct({ feeRateAnnual: "0.02", externalId: "B-var" });
    await seedOpeningBalance(variant.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });
    await runAndPersistClosing({ productId: variant.id, businessDate: "2025-01-06" });
    const [vAcct] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.productId, variant.id))
      .limit(1);
    await recordFeePayment({
      productId: variant.id,
      amount: "0.01",
      cashAccountId: vAcct!.id,
      clientSubmissionId: "sub-4",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });
    await runAndPersistClosing({ productId: variant.id, businessDate: "2025-01-07" });
    const [varSnap] = await db
      .select()
      .from(navSnapshots)
      .where(and(eq(navSnapshots.productId, variant.id), eq(navSnapshots.businessDate, "2025-01-07")));

    // Cota at D+1 is identical between baseline and variant.
    expect(varSnap!.officialCota).toBe(baseSnap!.officialCota);
  });

  it("5. amount > unpaid is rejected with fee_amount_exceeds_payable and nothing persists", async () => {
    const { product, account } = await seedSceneWithProvision();
    const before = await unpaid(product.id);
    const tooMuch = (before * 10 + 1000).toFixed(2);

    await expect(
      recordFeePayment({
        productId: product.id,
        amount: tooMuch,
        cashAccountId: account.id,
        clientSubmissionId: "sub-5",
      businessDate: "2025-01-06",
        operatorRole: "admin",
        operatorActor: "admin@test",
      }),
    ).rejects.toMatchObject({ code: "fee_amount_exceeds_payable" });

    const pays = await db.select().from(feePayments).where(eq(feePayments.productId, product.id));
    expect(pays.length).toBe(0);
  });

  it("6. duplicate clientSubmissionId returns the original row (idempotent)", async () => {
    const { product, account } = await seedSceneWithProvision();
    const r1 = await recordFeePayment({
      productId: product.id,
      amount: "0.01",
      cashAccountId: account.id,
      clientSubmissionId: "sub-dup",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });
    const r2 = await recordFeePayment({
      productId: product.id,
      amount: "0.05",
      cashAccountId: account.id,
      clientSubmissionId: "sub-dup",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });
    expect(r1.duplicate).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.payment.id).toBe(r1.payment.id);
    expect(r2.payment.amount).toBe("0.01");

    const pays = await db.select().from(feePayments).where(eq(feePayments.productId, product.id));
    expect(pays.length).toBe(1);
  });

  it("7. non-admin role is rejected (403 forbidden_role) and nothing persists", async () => {
    const { product, account } = await seedSceneWithProvision();
    await expect(
      recordFeePayment({
        productId: product.id,
        amount: "0.01",
        cashAccountId: account.id,
        clientSubmissionId: "sub-7",
      businessDate: "2025-01-06",
        operatorRole: "operator",
        operatorActor: "op@test",
      }),
    ).rejects.toMatchObject({ code: "forbidden_role", httpStatus: 403 });

    const pays = await db.select().from(feePayments).where(eq(feePayments.productId, product.id));
    expect(pays.length).toBe(0);
  });

  it("8. cash shortfall requires explicit acknowledgment", async () => {
    const { product, account } = await seedSceneWithProvision();
    // Drain the account to a tiny balance so any payment exceeds it.
    await db
      .update(cashAccounts)
      .set({ currentBalance: "0.001" })
      .where(eq(cashAccounts.id, account.id));

    await expect(
      recordFeePayment({
        productId: product.id,
        amount: "0.01",
        cashAccountId: account.id,
        clientSubmissionId: "sub-8a",
      businessDate: "2025-01-06",
        operatorRole: "admin",
        operatorActor: "admin@test",
      }),
    ).rejects.toMatchObject({ code: "cash_shortfall_unconfirmed" });

    const ok = await recordFeePayment({
      productId: product.id,
      amount: "0.01",
      cashAccountId: account.id,
      clientSubmissionId: "sub-8b",
      businessDate: "2025-01-06",
      acknowledgedCashShortfall: true,
      operatorRole: "admin",
      operatorActor: "admin@test",
    });
    expect(ok.duplicate).toBe(false);
  });

  it("9. fee summary reconciles: unpaid = sum(provisions) − sum(payments)", async () => {
    const { product, account } = await seedSceneWithProvision();
    // Make a couple of payments.
    await recordFeePayment({
      productId: product.id,
      amount: "0.01",
      cashAccountId: account.id,
      clientSubmissionId: "sub-9a",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });
    await recordFeePayment({
      productId: product.id,
      amount: "0.02",
      cashAccountId: account.id,
      clientSubmissionId: "sub-9b",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
    });

    const summary = await getFeeSummary(product.id);
    const provs = await db
      .select({ s: sql<string>`COALESCE(SUM(${feeProvisions.provisionAmount}), 0)::text` })
      .from(feeProvisions)
      .where(eq(feeProvisions.productId, product.id));
    const pays = await db
      .select({ s: sql<string>`COALESCE(SUM(${feePayments.amount}), 0)::text` })
      .from(feePayments)
      .where(eq(feePayments.productId, product.id));
    const expected = (Number(provs[0]!.s) - Number(pays[0]!.s)).toFixed(2);
    expect(Number(summary.unpaidBalance).toFixed(2)).toBe(expected);
    expect(Number(summary.totalPaid).toFixed(2)).toBe("0.03");
  });

  it("10. accounting bridge: cash↓ == payable↓; cota unchanged; audit row emitted", async () => {
    const { product, account } = await seedSceneWithProvision();

    const [acctBefore] = await db.select().from(cashAccounts).where(eq(cashAccounts.id, account.id));
    const unpaidBefore = await unpaid(product.id);
    const [cotaBefore] = await db
      .select()
      .from(cotaHistory)
      .where(eq(cotaHistory.productId, product.id));

    const amount = (Math.min(unpaidBefore, Number(acctBefore!.currentBalance)) / 2).toFixed(2);

    const r = await recordFeePayment({
      productId: product.id,
      amount,
      cashAccountId: account.id,
      clientSubmissionId: "sub-10",
      businessDate: "2025-01-06",
      operatorRole: "admin",
      operatorActor: "admin@test",
      note: "teste bridge",
    });

    const [acctAfter] = await db.select().from(cashAccounts).where(eq(cashAccounts.id, account.id));
    const unpaidAfter = await unpaid(product.id);
    const [cotaAfter] = await db
      .select()
      .from(cotaHistory)
      .where(eq(cotaHistory.productId, product.id));

    // cash ↓ by exactly amount
    expect((Number(acctBefore!.currentBalance) - Number(acctAfter!.currentBalance)).toFixed(2)).toBe(amount);
    // payable ↓ by exactly amount
    expect((unpaidBefore - unpaidAfter).toFixed(2)).toBe(amount);
    // net economic NAV bridge: the two reductions cancel — i.e., the cash
    // reduction equals the payable reduction (proved by the two asserts above).
    // cota unchanged
    expect(cotaAfter!.cotaValue).toBe(cotaBefore!.cotaValue);

    // audit row
    const audits = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityType, "fee_payment"), eq(auditEvents.entityId, r.payment.id)));
    expect(audits.length).toBe(1);
    expect(audits[0]!.action).toBe("fee_payment.recorded");
  });

  it("11. concurrent closing(D+1) and fee payment(D) serialize via product-global lock", async () => {
    const { product, account } = await seedSceneWithProvision();
    const before = await unpaid(product.id);
    const amt = (before / 4).toFixed(2);

    // Fire both in parallel; they must serialize on the product-global lock
    // and both succeed without corruption.
    const [r1, r2] = await Promise.all([
      runAndPersistClosing({ productId: product.id, businessDate: "2025-01-07" }),
      recordFeePayment({
        productId: product.id,
        amount: amt,
        cashAccountId: account.id,
        clientSubmissionId: "sub-12-conc",
        businessDate: "2025-01-06",
        operatorRole: "admin",
        operatorActor: "admin@test",
      }),
    ]);
    expect(r1.status).not.toBe("blocked");
    expect(r2.duplicate).toBe(false);

    // Final unpaid balance reflects exactly the one payment.
    const after = await unpaid(product.id);
    // after = sum(provisions through 2025-01-07) - amt
    const s = await getFeeSummary(product.id);
    expect(Number(s.totalPaid)).toBeCloseTo(Number(amt), 2);
    expect(after).toBeCloseTo(Number(s.totalProvisioned) - Number(amt), 2);
  });
});
