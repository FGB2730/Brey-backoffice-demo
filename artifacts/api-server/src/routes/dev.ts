import { Router, type IRouter } from "express";
import { requireRole } from "../middlewares/auth";
import {
  db,
  auditEvents,
  fxPartnerPayouts,
  cashAccounts,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { upsertBusinessDays } from "../services/calendar";
import { upsertProduct } from "../services/products";
import { loadOpeningBalances } from "../services/opening";
import { registerEvent, registerEventWithSideEffects } from "../services/events";
import { setAssetPrice } from "../services/prices";
import { runAndPersistClosing } from "../services/closing";
import { transitionPayout } from "../services/redemption-payouts";

const router: IRouter = Router();

const DEMO_EXTERNAL_ID = "BREY-DEMO-DEV";

router.post("/dev/seed-demo", requireRole("admin"), async (_req, res) => {
  if (process.env.NODE_ENV === "production") {
    res.status(403).json({ error: "demo seed disabled in production" });
    return;
  }
  try {
    const result = await seedDemo();
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({
      error: e instanceof Error ? e.message : String(e),
    });
  }
});

async function seedDemo() {
  await upsertBusinessDays(makeCalendar("2024-12-30", "2027-12-31"));

  const product = await upsertProduct({
    externalId: DEMO_EXTERNAL_ID,
    name: "BREY Demo — dados fictícios",
    feeRateAnnual: "0.02",
    feeBasisDays: 252,
    activeFrom: "2025-01-01",
  });

  try {
    await loadOpeningBalances({
      productId: product.id,
      effectiveBusinessDate: "2025-01-02",
      openingCota: "1.00000000",
      openingUnitsOutstanding: "20000",
      openingPostBatchEconomicNav: "20000.00",
      openingFeePayable: "0",
      openingResidual: "0",
      openingCashByAccount: [
        { accountName: "Main Bank", amount: "10000.00" },
        { accountName: "Transitional Investments", amount: "0.00" },
      ],
      openingAssetPositions: [
        { ticker: "LFTS11", quantity: "100", avgCost: "100.00" },
      ],
      openingUserPositions: [
        { fxPartnerUserId: "demo-user-alice", unitsTotal: "12000" },
        { fxPartnerUserId: "demo-user-bob", unitsTotal: "8000" },
      ],
    });
  } catch (e) {
    return {
      productId: product.id,
      productExternalId: product.externalId,
      message:
        "Demo seed already present (opening balance exists). Use the existing product.",
      reason: e instanceof Error ? e.message : String(e),
    };
  }

  for (const [date, price] of [
    ["2025-01-02", "100.20"],
    ["2025-01-03", "100.45"],
    ["2025-01-06", "100.70"],
    ["2025-01-07", "100.95"],
    ["2025-01-08", "101.10"],
  ] as const) {
    await setAssetPrice({
      productId: product.id,
      ticker: "LFTS11",
      businessDate: date,
      closePrice: price,
      source: "demo",
    });
  }

  await registerEvent({
    productId: product.id,
    kind: "investment",
    source: "demo",
    externalEventId: "demo-inv-1",
    fxPartnerUserId: "demo-user-alice",
    brlAmount: "500.00",
    receivedAtUtc: "2025-01-03T10:00:00Z",
  });
  await registerEvent({
    productId: product.id,
    kind: "investment",
    source: "demo",
    externalEventId: "demo-inv-2",
    fxPartnerUserId: "demo-user-carol",
    brlAmount: "800.00",
    receivedAtUtc: "2025-01-08T10:00:00Z",
  });

  await registerEventWithSideEffects({
    productId: product.id,
    kind: "redemption",
    source: "demo",
    externalEventId: "demo-red-1",
    fxPartnerUserId: "demo-user-bob",
    units: "1000",
    receivedAtUtc: "2025-01-06T10:00:00Z",
  });
  await registerEventWithSideEffects({
    productId: product.id,
    kind: "redemption",
    source: "demo",
    externalEventId: "demo-red-2",
    fxPartnerUserId: "demo-user-alice",
    units: "200",
    receivedAtUtc: "2025-01-06T11:00:00Z",
  });
  await registerEventWithSideEffects({
    productId: product.id,
    kind: "redemption",
    source: "demo",
    externalEventId: "demo-red-3",
    fxPartnerUserId: "demo-user-bob",
    units: "500",
    receivedAtUtc: "2025-01-07T10:00:00Z",
  });

  const closings: Array<{ businessDate: string; status: string }> = [];
  for (const date of ["2025-01-02", "2025-01-03", "2025-01-06", "2025-01-07"]) {
    const r = await runAndPersistClosing({
      productId: product.id,
      businessDate: date,
      dryRun: false,
      actor: "demo-operator",
    });
    closings.push({ businessDate: date, status: r.status });
  }

  const [mainBank] = await db
    .select()
    .from(cashAccounts)
    .where(
      and(
        eq(cashAccounts.productId, product.id),
        eq(cashAccounts.name, "Main Bank"),
      ),
    )
    .limit(1);
  const payouts = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.productId, product.id))
    .orderBy(fxPartnerPayouts.createdAt);
  const payoutFixtures: Array<{ id: string; finalStatus: string }> = [];
  const safeTransition = async (
    body: Parameters<typeof transitionPayout>[0],
  ): Promise<boolean> => {
    try {
      await transitionPayout(body);
      return true;
    } catch {
      return false;
    }
  };
  if (payouts[0]) {
    payoutFixtures.push({ id: payouts[0].id, finalStatus: "ready_to_send" });
  }
  if (payouts[1]) {
    const sent = await safeTransition({
      payoutId: payouts[1].id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: `seed-${payouts[1].id}-sent`,
      operatorRole: "admin",
      operatorActor: "demo-operator",
      externalRef: "FXP-DEMO-0001",
    });
    payoutFixtures.push({
      id: payouts[1].id,
      finalStatus: sent ? "sent_to_fx_partner" : "ready_to_send",
    });
  }
  if (payouts[2]) {
    let final = "ready_to_send";
    if (
      await safeTransition({
        payoutId: payouts[2].id,
        toStatus: "sent_to_fx_partner",
        clientSubmissionId: `seed-${payouts[2].id}-sent`,
        operatorRole: "admin",
        operatorActor: "demo-operator",
        externalRef: "FXP-DEMO-0002",
      })
    ) {
      final = "sent_to_fx_partner";
      if (
        await safeTransition({
          payoutId: payouts[2].id,
          toStatus: "processing",
          clientSubmissionId: `seed-${payouts[2].id}-proc`,
          operatorRole: "admin",
          operatorActor: "demo-operator",
        })
      ) {
        final = "processing";
        if (
          mainBank &&
          (await safeTransition({
            payoutId: payouts[2].id,
            toStatus: "paid",
            clientSubmissionId: `seed-${payouts[2].id}-paid`,
            operatorRole: "admin",
            operatorActor: "demo-operator",
            cashAccountId: mainBank.id,
            paidAmountBrl: payouts[2].brlAmount,
            bankRef: "PIX-DEMO-0002",
            acknowledgedCashShortfall: true,
          }))
        ) {
          final = "paid";
        }
      }
    }
    payoutFixtures.push({ id: payouts[2].id, finalStatus: final });
  }

  await db.insert(auditEvents).values([
    {
      actor: "demo-operator",
      entityType: "product",
      entityId: product.id,
      action: "demo_seed_loaded",
      reason: "BREY demo seed (dev only) loaded — dados fictícios",
    },
  ]);

  return {
    productId: product.id,
    productExternalId: product.externalId,
    closings,
    payoutFixtures,
    note: "Demo seed loaded with synthetic data only.",
  };
}

function makeCalendar(start: string, endInclusive: string) {
  const entries: Array<{ date: string; isBusinessDay: boolean; note?: string | null }> = [];
  const d = new Date(`${start}T00:00:00Z`);
  const end = new Date(`${endInclusive}T00:00:00Z`);
  while (d <= end) {
    const dow = d.getUTCDay();
    entries.push({
      date: d.toISOString().slice(0, 10),
      isBusinessDay: dow !== 0 && dow !== 6,
      note: null,
    });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return entries;
}

export default router;
