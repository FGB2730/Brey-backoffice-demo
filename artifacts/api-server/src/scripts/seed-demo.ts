import { and, eq, sql } from "drizzle-orm";
import {
  db,
  products,
  operators,
  fxPartnerUsers,
  cashAccounts,
  fxPartnerPayouts,
  auditEvents,
  openingBalances,
} from "@workspace/db";
import { upsertBusinessDays } from "../services/calendar";
import { loadOpeningBalances } from "../services/opening";
import { setAssetPrice } from "../services/prices";
import { confirmWithMockFxPartner } from "../services/mockFxPartner";
import { registerTrade } from "../services/trades";
import { registerCashTransfer } from "../services/cash-transfers";
import { runAndPersistClosing } from "../services/closing";
import { transitionPayout } from "../services/redemption-payouts";
import { fxPartnerClaimPay } from "../services/fxPartnerClaimPay";
import { recordFeePayment } from "../services/fee-revenue";
import { refreshAllOpenPlans } from "../services/liquidity-planning";

const DEMO_PRODUCT_ID = "00000000-0000-4000-8000-000000000001";
const DEMO_EXTERNAL_ID = "BREY-DEMO";
const DEMO_ACTOR = "demo-operador@brey.test";

const HOLIDAYS = new Set([
  "2026-05-01",
  "2026-06-04",
  "2026-09-07",
  "2026-10-12",
  "2026-11-02",
  "2026-11-15",
  "2026-11-20",
  "2026-12-25",
  "2027-01-01",
]);

const DEMO_INVESTORS = [
  { id: "demo-cotista-01", name: "Camila Nogueira", doc: "000.000.000-00", email: "camila.nogueira@demo.invalid" },
  { id: "demo-cotista-02", name: "Bruno Vasconcelos", doc: "000.000.000-00", email: "bruno.vasconcelos@demo.invalid" },
  { id: "demo-cotista-03", name: "Larissa Teixeira", doc: "000.000.000-00", email: "larissa.teixeira@demo.invalid" },
  { id: "demo-cotista-04", name: "Henrique Prado", doc: "000.000.000-00", email: "henrique.prado@demo.invalid" },
  { id: "demo-cotista-05", name: "Renata Albuquerque", doc: "000.000.000-00", email: "renata.albuquerque@demo.invalid" },
  { id: "demo-cotista-06", name: "Thiago Monteiro", doc: "000.000.000-00", email: "thiago.monteiro@demo.invalid" },
  { id: "demo-cotista-07", name: "Beatriz Siqueira", doc: "000.000.000-00", email: "beatriz.siqueira@demo.invalid" },
  { id: "demo-cotista-08", name: "Marcelo Tavares", doc: "000.000.000-00", email: "marcelo.tavares@demo.invalid" },
] as const;

function buildCalendar(start: string, endInclusive: string) {
  const entries: Array<{ date: string; isBusinessDay: boolean; note: string | null }> = [];
  const d = new Date(`${start}T00:00:00Z`);
  const end = new Date(`${endInclusive}T00:00:00Z`);
  while (d <= end) {
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    const isHoliday = HOLIDAYS.has(iso);
    const isBusinessDay = dow !== 0 && dow !== 6 && !isHoliday;
    entries.push({
      date: iso,
      isBusinessDay,
      note: isHoliday ? "Feriado nacional (demo)" : null,
    });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return entries;
}

async function resetAllData() {
  await db.execute(sql`
    TRUNCATE TABLE
      payout_transition_idempotency,
      fx_partner_payouts,
      liquidity_bridge_allocations,
      liquidity_plans,
      operational_exceptions,
      redemption_payables,
      fee_payments,
      fee_provisions,
      pending_investment_allocations,
      nav_breakdown_lines,
      cota_history,
      nav_snapshots,
      calculation_runs,
      daily_closings,
      residual_ledger,
      audit_events,
      capital_flow_batches,
      redemption_requests,
      investment_requests,
      fx_partner_events,
      unit_ledger,
      cash_movements,
      cash_accounts,
      asset_movements,
      asset_positions,
      trades,
      brokerage_notes,
      asset_prices,
      assets,
      fx_partner_user_positions_snapshot,
      fx_partner_users,
      opening_balances,
      business_calendar,
      operators,
      products,
      settings
    CASCADE
  `);
}

async function seedDemo(shouldReset: boolean) {
  process.env.BREY_PRODUCT_ID = DEMO_PRODUCT_ID;

  if (shouldReset) {
    console.log("[demo] Resetting database...");
    await resetAllData();
  }

  // Check idempotency when not resetting
  const existingOb = await db
    .select({ id: openingBalances.id })
    .from(openingBalances)
    .where(eq(openingBalances.productId, DEMO_PRODUCT_ID))
    .limit(1);

  if (existingOb.length > 0) {
    console.log("[demo] BREY Demo already seeded. Run `pnpm run demo:reset` to recreate.");
    return;
  }

  console.log("[demo] Seeding calendar (2026-05-01 to 2027-03-31)...");
  const calendar = buildCalendar("2026-05-01", "2027-03-31");
  await upsertBusinessDays(calendar);

  // Upsert demo operator
  await db
    .insert(operators)
    .values({
      email: DEMO_ACTOR,
      role: "admin",
      externalAuthId: "demo-operador",
      isActive: true,
    })
    .onConflictDoNothing();

  // Upsert BREY Demo product with fixed UUID matching product-guard default
  await db
    .insert(products)
    .values({
      id: DEMO_PRODUCT_ID,
      externalId: DEMO_EXTERNAL_ID,
      name: "BREY Demo",
      feeRateAnnual: "0.02",
      feeBasisDays: 252,
      decimalsCota: 8,
      decimalsUnits: 8,
      activeFrom: "2026-06-01",
    })
    .onConflictDoNothing();

  // Register all 8 fictitious investors
  for (const inv of DEMO_INVESTORS) {
    await db
      .insert(fxPartnerUsers)
      .values({
        productId: DEMO_PRODUCT_ID,
        fxPartnerUserId: inv.id,
        name: inv.name,
        document: inv.doc,
        email: inv.email,
      })
      .onConflictDoNothing();
  }

  console.log("[demo] Loading opening balance on 2026-06-01...");
  // Initial 4 cotistas (R$ 15k–60k each, total R$ 140k)
  // Assets: USDC (10,000 @ R$ 5.00 = R$ 50,000) + RFDI-DEMO (500 @ R$ 100.00 = R$ 50,000) + Cash R$ 40,000
  await loadOpeningBalances({
    productId: DEMO_PRODUCT_ID,
    effectiveBusinessDate: "2026-06-01",
    openingCota: "1.00000000",
    openingUnitsOutstanding: "140000",
    openingPostBatchEconomicNav: "140000.00",
    openingFeePayable: "0",
    openingResidual: "0",
    openingCashByAccount: [
      { accountName: "Main Bank", amount: "40000.00" },
    ],
    openingAssetPositions: [
      { ticker: "USDC", quantity: "10000", avgCost: "5.00000000" },
      { ticker: "RFDI-DEMO", quantity: "500", avgCost: "100.00000000" },
    ],
    openingUserPositions: [
      { fxPartnerUserId: "demo-cotista-01", unitsTotal: "25000" },
      { fxPartnerUserId: "demo-cotista-02", unitsTotal: "40000" },
      { fxPartnerUserId: "demo-cotista-03", unitsTotal: "60000" },
      { fxPartnerUserId: "demo-cotista-04", unitsTotal: "15000" },
    ],
    notes: "Saldo inaugural fictício do fundo BREY Demo.",
  });

  // Collect business days from 2026-06-01 through 2026-12-18
  const bdays = calendar
    .filter((c) => c.isBusinessDay && c.date >= "2026-06-01" && c.date <= "2026-12-18")
    .map((c) => c.date);

  console.log(`[demo] Generating daily prices for ${bdays.length} business days (USDC + RFDI-DEMO)...`);
  const priceMap = new Map<string, { usdc: string; rfdi: string }>();
  for (let i = 0; i < bdays.length; i++) {
    const date = bdays[i]!;
    // Smooth fixed-income accrual (~11% a.a.) + gentle deterministic FX curve for USDC
    const rfdi = (100 * Math.pow(1.11, i / 252)).toFixed(4);
    const usdc = (5.0 + 0.0018 * i + 0.04 * Math.sin(i / 7)).toFixed(4);
    priceMap.set(date, { usdc, rfdi });
    await setAssetPrice({
      productId: DEMO_PRODUCT_ID,
      ticker: "RFDI-DEMO",
      businessDate: date,
      closePrice: rfdi,
      source: "demo",
    });
    await setAssetPrice({
      productId: DEMO_PRODUCT_ID,
      ticker: "USDC",
      businessDate: date,
      closePrice: usdc,
      source: "demo",
    });
  }

  // Schedule of realistic operational events across 6 months (R$ 5k–80k per cotista)
  type ScheduledEvent =
    | { date: string; kind: "investment"; id: string; user: string; brl: string }
    | { date: string; kind: "redemption"; id: string; user: string; units: string };

  const eventsByDate = new Map<string, ScheduledEvent[]>();
  const scheduleEvent = (ev: ScheduledEvent) => {
    const list = eventsByDate.get(ev.date) ?? [];
    list.push(ev);
    eventsByDate.set(ev.date, list);
  };

  // Aportes across June–December (bringing all 8 cotistas into the fund)
  scheduleEvent({ date: "2026-06-10", kind: "investment", id: "demo-inv-001", user: "demo-cotista-05", brl: "35000.00" });
  scheduleEvent({ date: "2026-06-22", kind: "investment", id: "demo-inv-002", user: "demo-cotista-06", brl: "18000.00" });
  scheduleEvent({ date: "2026-07-08", kind: "investment", id: "demo-inv-003", user: "demo-cotista-07", brl: "72000.00" });
  scheduleEvent({ date: "2026-07-20", kind: "investment", id: "demo-inv-004", user: "demo-cotista-01", brl: "12000.00" });
  scheduleEvent({ date: "2026-08-06", kind: "investment", id: "demo-inv-005", user: "demo-cotista-08", brl: "8500.00" });
  scheduleEvent({ date: "2026-08-18", kind: "investment", id: "demo-inv-006", user: "demo-cotista-04", brl: "10000.00" });
  scheduleEvent({ date: "2026-09-14", kind: "investment", id: "demo-inv-007", user: "demo-cotista-02", brl: "15000.00" });
  scheduleEvent({ date: "2026-10-15", kind: "investment", id: "demo-inv-008", user: "demo-cotista-05", brl: "9000.00" });
  scheduleEvent({ date: "2026-11-10", kind: "investment", id: "demo-inv-009", user: "demo-cotista-06", brl: "14000.00" });
  scheduleEvent({ date: "2026-12-07", kind: "investment", id: "demo-inv-010", user: "demo-cotista-08", brl: "6500.00" });

  // Historical redemptions (cotized D+1, paid & reconciled D+2 via mock FX Partner)
  scheduleEvent({ date: "2026-08-12", kind: "redemption", id: "demo-red-001", user: "demo-cotista-03", units: "12000" });
  scheduleEvent({ date: "2026-09-21", kind: "redemption", id: "demo-red-002", user: "demo-cotista-02", units: "8000" });
  scheduleEvent({ date: "2026-10-22", kind: "redemption", id: "demo-red-003", user: "demo-cotista-07", units: "15000" });
  scheduleEvent({ date: "2026-11-18", kind: "redemption", id: "demo-red-004", user: "demo-cotista-01", units: "5000" });

  // Recent redemption cotized on 2026-12-16, payable open in ready_to_send for demo exploration
  scheduleEvent({ date: "2026-12-15", kind: "redemption", id: "demo-red-005", user: "demo-cotista-05", units: "6000" });

  // Trades to deploy inflows into RFDI-DEMO and USDC
  const tradesByDate = new Map<string, Array<{ ticker: string; qty: string; transfer: string }>>([
    ["2026-06-15", [{ ticker: "RFDI-DEMO", qty: "250", transfer: "26000.00" }]],
    ["2026-07-13", [
      { ticker: "RFDI-DEMO", qty: "400", transfer: "42000.00" },
      { ticker: "USDC", qty: "5000", transfer: "26000.00" },
    ]],
    ["2026-09-17", [{ ticker: "RFDI-DEMO", qty: "150", transfer: "16000.00" }]],
    ["2026-11-13", [{ ticker: "USDC", qty: "2000", transfer: "11000.00" }]],
  ]);

  const [mainBank] = await db
    .select()
    .from(cashAccounts)
    .where(and(eq(cashAccounts.productId, DEMO_PRODUCT_ID), eq(cashAccounts.name, "Main Bank")))
    .limit(1);
  let [brokerAcct] = await db
    .select()
    .from(cashAccounts)
    .where(and(eq(cashAccounts.productId, DEMO_PRODUCT_ID), eq(cashAccounts.name, "Broker")))
    .limit(1);
  if (!brokerAcct) {
    [brokerAcct] = await db
      .insert(cashAccounts)
      .values({
        productId: DEMO_PRODUCT_ID,
        name: "Broker",
        kind: "broker",
        currentBalance: "0.00",
      })
      .returning();
  }

  if (!mainBank || !brokerAcct) {
    throw new Error("Expected Main Bank and Broker accounts after opening balance");
  }

  console.log("[demo] Running 6 months of daily operations (events -> trades -> closings -> D+2 mock FX payouts)...");
  // Close every business day from 2026-06-02 through 2026-12-17
  const closingDays = bdays.filter((d) => d >= "2026-06-02" && d <= "2026-12-17");

  let closedCount = 0;
  let paidCount = 0;

  for (const date of closingDays) {
    // 1. Register events arriving on this date via mock FX Partner
    const dayEvents = eventsByDate.get(date) ?? [];
    for (const ev of dayEvents) {
      if (ev.kind === "investment") {
        await confirmWithMockFxPartner(DEMO_PRODUCT_ID, {
          operation: "investment",
          externalEventId: ev.id,
          participantId: ev.user,
          brlAmount: ev.brl,
          receivedAtUtc: `${date}T13:00:00.000Z`,
        });
      } else {
        await confirmWithMockFxPartner(DEMO_PRODUCT_ID, {
          operation: "redemption",
          externalEventId: ev.id,
          participantId: ev.user,
          units: ev.units,
          receivedAtUtc: `${date}T13:00:00.000Z`,
        });
      }
    }

    // 2. Execute scheduled portfolio trades (with internal cash transfer bank -> broker)
    const dayTrades = tradesByDate.get(date) ?? [];
    const prices = priceMap.get(date)!;
    for (const t of dayTrades) {
      await registerCashTransfer({
        productId: DEMO_PRODUCT_ID,
        fromAccountId: mainBank.id,
        toAccountId: brokerAcct.id,
        amount: t.transfer,
        businessDate: date,
        description: `Transferência para compra de ${t.ticker}`,
      });
      await registerTrade({
        productId: DEMO_PRODUCT_ID,
        ticker: t.ticker,
        side: "buy",
        quantity: t.qty,
        grossPrice: t.ticker === "USDC" ? prices.usdc : prices.rfdi,
        brokerage: "5.00",
        tradeBusinessDate: date,
        brokerageNoteRef: `DEMO-NOTA-${date}`,
      });
    }

    // 3. Run and persist the real daily closing (NAV, fee provision, cota, batch cotization)
    const closing = await runAndPersistClosing({
      productId: DEMO_PRODUCT_ID,
      businessDate: date,
      dryRun: false,
      actor: DEMO_ACTOR,
    });
    if (closing.status !== "closed") {
      throw new Error(`Closing failed on ${date}: ${closing.status} ${JSON.stringify(closing.blockingValidations)}`);
    }
    closedCount++;

    // 4. Settle any D+2 payouts due on this date (for historical redemptions before Dec)
    if (date <= "2026-12-10") {
      const duePayouts = await db
        .select()
        .from(fxPartnerPayouts)
        .where(
          and(
            eq(fxPartnerPayouts.productId, DEMO_PRODUCT_ID),
            eq(fxPartnerPayouts.status, "ready_to_send"),
            eq(fxPartnerPayouts.expectedPaymentBusinessDate, date),
          ),
        );

      for (const p of duePayouts) {
        const pix = await fxPartnerClaimPay(`demo-txn-${p.id}`, p.brlAmount);
        const extRef = `DEMO-FX-${p.id.slice(0, 8)}`;
        const bankRef = `DEMO-USDC-${p.id.slice(0, 8)}`;
        await transitionPayout({
          payoutId: p.id,
          toStatus: "sent_to_fx_partner",
          clientSubmissionId: `demo-seed-${p.id}-sent`,
          operatorRole: "admin",
          operatorActor: DEMO_ACTOR,
          externalRef: extRef,
          note: `Simulado via FX Partner (${pix.currency ?? "USDC"})`,
        });
        await transitionPayout({
          payoutId: p.id,
          toStatus: "processing",
          clientSubmissionId: `demo-seed-${p.id}-proc`,
          operatorRole: "admin",
          operatorActor: DEMO_ACTOR,
        });
        await transitionPayout({
          payoutId: p.id,
          toStatus: "paid",
          clientSubmissionId: `demo-seed-${p.id}-paid`,
          operatorRole: "admin",
          operatorActor: DEMO_ACTOR,
          cashAccountId: mainBank.id,
          paidAmountBrl: p.brlAmount,
          bankRef,
          acknowledgedCashShortfall: true,
        });
        await transitionPayout({
          payoutId: p.id,
          toStatus: "reconciled",
          clientSubmissionId: `demo-seed-${p.id}-rec`,
          operatorRole: "admin",
          operatorActor: DEMO_ACTOR,
          reconciliationReference: bankRef,
        });
        paidCount++;
      }
    }

    // 5. Periodic fee withdrawals (Sept 30 & Nov 30)
    if (date === "2026-09-30" || date === "2026-11-30") {
      await recordFeePayment({
        productId: DEMO_PRODUCT_ID,
        amount: "300.00",
        cashAccountId: mainBank.id,
        businessDate: date,
        note: `Retirada parcial de taxa de administração (${date})`,
        clientSubmissionId: `demo-fee-${date}`,
        operatorRole: "admin",
        operatorActor: DEMO_ACTOR,
      });
    }
  }

  // 6. Register open events on 2026-12-18 (today) so the demo has:
  //    - A pending investment available as a liquidity bridge candidate
  //    - A future redemption to settle (cotization 2026-12-21, payment 2026-12-22) with an active Liquidity Plan
  await confirmWithMockFxPartner(DEMO_PRODUCT_ID, {
    operation: "investment",
    externalEventId: "demo-inv-011",
    participantId: "demo-cotista-03",
    brlAmount: "9500.00",
    receivedAtUtc: "2026-12-18T13:00:00.000Z",
  });
  await confirmWithMockFxPartner(DEMO_PRODUCT_ID, {
    operation: "redemption",
    externalEventId: "demo-red-006",
    participantId: "demo-cotista-04",
    units: "7500",
    receivedAtUtc: "2026-12-18T13:30:00.000Z",
  });
  await refreshAllOpenPlans(DEMO_PRODUCT_ID, DEMO_ACTOR);

  await db.insert(auditEvents).values({
    actor: DEMO_ACTOR,
    entityType: "product",
    entityId: DEMO_PRODUCT_ID,
    action: "demo_seed_completed",
    reason: `BREY Demo inicializado com 8 cotistas fictícios, ${closedCount} fechamentos publicados e ${paidCount} resgates liquidados e conciliados via mock do FX Partner.`,
  });

  console.log(
    `[demo] Done! Product=${DEMO_PRODUCT_ID}, closings=${closedCount}, reconciledPayouts=${paidCount}, open future redemption & liquidity plan ready.`,
  );
}

const shouldReset = process.argv.includes("--reset");
seedDemo(shouldReset)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[demo] Seed failed:", err);
    process.exit(1);
  });
