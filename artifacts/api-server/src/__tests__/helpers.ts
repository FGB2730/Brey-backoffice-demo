import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { upsertBusinessDays } from "../services/calendar";
import { upsertProduct } from "../services/products";
import { loadOpeningBalances } from "../services/opening";
import { setConfiguredProductIdForTests } from "../middlewares/product-guard";

export const truncateAll = async (): Promise<void> => {
  // Safety guard: refuse to truncate unless we are clearly running against a
  // test database.  This prevents accidental data loss if a developer runs a
  // test file while DATABASE_URL points at the dev or prod database.
  const url = process.env.DATABASE_URL ?? "";
  const isTestDb = url.includes("_test") || url.includes("test_");
  const isTestEnv = process.env.NODE_ENV === "test";
  if (!isTestDb && !isTestEnv) {
    throw new Error(
      `truncateAll() refused: DATABASE_URL does not look like a test database ` +
        `("${url}") and NODE_ENV is not "test". ` +
        `Set DATABASE_URL to a database whose name contains "_test", or set NODE_ENV=test.`,
    );
  }
  // Order matters due to FKs; using CASCADE simplifies it.
  // Retry on transient deadlocks: TRUNCATE acquires AccessExclusiveLock on
  // 30+ tables; occasional idle-pool connections can trigger 40P01.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await runTruncate();
      return;
    } catch (e: unknown) {
      const code = (e as { cause?: { code?: string }; code?: string })?.cause?.code
        ?? (e as { code?: string })?.code;
      if (code !== "40P01" || attempt === 4) throw e;
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
};

const runTruncate = async (): Promise<void> => {
  await db.execute(sql`
    TRUNCATE TABLE
      payout_transition_idempotency,
      fx_partner_payouts,
      liquidity_bridge_allocations,
      liquidity_plans,
      pending_investment_allocations,
      redemption_payables,
      fee_payments,
      fee_provisions,
      cota_history,
      nav_breakdown_lines,
      nav_snapshots,
      daily_closings,
      calculation_runs,
      audit_events,
      residual_ledger,
      unit_ledger,
      cash_movements,
      asset_movements,
      asset_positions,
      trades,
      brokerage_notes,
      asset_prices,
      assets,
      cash_accounts,
      fx_partner_user_positions_snapshot,
      operational_exceptions,
      redemption_requests,
      investment_requests,
      fx_partner_events,
      capital_flow_batches,
      opening_balances,
      fx_partner_users,
      operators,
      business_calendar,
      settings,
      products
    RESTART IDENTITY CASCADE
  `);
};

export const seedCalendar = async (
  start: string,
  endInclusive: string,
  optsOrLegacy: boolean | { weekendsAreHolidays?: boolean; holidays?: string[] } = true,
): Promise<void> => {
  const opts =
    typeof optsOrLegacy === "boolean"
      ? { weekendsAreHolidays: optsOrLegacy, holidays: [] as string[] }
      : { weekendsAreHolidays: optsOrLegacy.weekendsAreHolidays ?? true, holidays: optsOrLegacy.holidays ?? [] };
  const holidaySet = new Set(opts.holidays);
  const entries: Array<{ date: string; isBusinessDay: boolean }> = [];
  const d = new Date(`${start}T00:00:00Z`);
  const end = new Date(`${endInclusive}T00:00:00Z`);
  while (d <= end) {
    const dow = d.getUTCDay(); // 0 = Sunday
    const yyyyMmDd = d.toISOString().slice(0, 10);
    const weekendOk = opts.weekendsAreHolidays ? dow !== 0 && dow !== 6 : true;
    entries.push({
      date: yyyyMmDd,
      isBusinessDay: weekendOk && !holidaySet.has(yyyyMmDd),
    });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  await upsertBusinessDays(entries);
};

export const seedProduct = async (params?: { feeRateAnnual?: string; externalId?: string }) => {
  // Default to 0% fee so opening-balance/closing tests can reason about cota
  // without a tiny daily fee perturbing every NAV. Tests for fees override.
  // Each call gets a fresh external_id so concurrent test files don't collide
  // on the (product, business_date) unique constraints.
  const externalId =
    params?.externalId ?? `BREY-${Math.random().toString(36).slice(2, 10)}`;
  const product = await upsertProduct({
    externalId,
    name: "BREY Main Product",
    feeRateAnnual: params?.feeRateAnnual ?? "0",
    feeBasisDays: 252,
    activeFrom: "2025-01-01",
  });
  // Automatically configure the product guard seam so route handlers accept
  // this product's UUID. This keeps the full test suite working without
  // requiring each test file to import and call setConfiguredProductIdForTests.
  // The seam is only effective in NODE_ENV=test (throws otherwise).
  setConfiguredProductIdForTests(product.id);
  return product;
};

export const seedOpeningBalance = async (
  productId: string,
  params?: {
    effectiveBusinessDate?: string;
    openingCota?: string;
    openingUnitsOutstanding?: string;
    openingPostBatchEconomicNav?: string;
    cashAmount?: string;
    userPositions?: Array<{ fxPartnerUserId: string; unitsTotal: string }>;
  },
) => {
  return loadOpeningBalances({
    productId,
    effectiveBusinessDate: params?.effectiveBusinessDate ?? "2025-01-01",
    openingCota: params?.openingCota ?? "1.00000000",
    openingUnitsOutstanding: params?.openingUnitsOutstanding ?? "10000",
    openingPostBatchEconomicNav: params?.openingPostBatchEconomicNav ?? "10000.00",
    openingFeePayable: "0",
    openingResidual: "0",
    openingCashByAccount: [{ accountName: "Main Bank", amount: params?.cashAmount ?? "10000.00" }],
    openingAssetPositions: [],
    openingUserPositions: params?.userPositions ?? [{ fxPartnerUserId: "user-1", unitsTotal: "10000" }],
  });
};
