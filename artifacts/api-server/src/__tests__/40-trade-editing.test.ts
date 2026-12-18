/**
 * 40 — Admin trade-cost editing (PATCH /api/trades/:id)
 *
 * Covers the strict-body validation, the product-divergence 409, the three
 * lock-time guards (day closed / pending investment / later trades), the Δ
 * arithmetic and its atomic downstream effects (trade, asset movement,
 * position avgCost, broker cash, audit), and — critically — that a failure
 * AFTER intermediate writes rolls the whole transaction back (T8).
 *
 * Cost total for Δ EXCLUDES IRRF.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { eq, and } from "drizzle-orm";
import {
  db,
  trades,
  assets,
  assetMovements,
  assetPositions,
  cashAccounts,
  cashMovements,
  auditEvents,
} from "@workspace/db";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator } from "./auth-helpers";
import { setConfiguredProductIdForTests } from "../middlewares/product-guard";
import { registerTrade } from "../services/trades";
import { setAssetPrice } from "../services/prices";
import { runAndPersistClosing } from "../services/closing";
import { setEditFailAfterWritesForTests } from "../services/trade-editing";
import { D } from "@workspace/calc";

const BLOCK = {
  dayClosed: "Operação em dia já fechado. Não é possível editar.",
  pendingInvestment: "Operação vinculada a aporte pendente. Edição não suportada.",
  laterTrades: "Existem operações posteriores neste ativo. Edição não suportada.",
};

async function baseSetup() {
  const product = await seedProduct();
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-01",
    openingCota: "1.00000000",
    openingUnitsOutstanding: "10000",
    openingPostBatchEconomicNav: "10000.00",
    cashAmount: "10000.00",
    userPositions: [{ fxPartnerUserId: "u-A", unitsTotal: "10000" }],
  });
  return product;
}

// Register a buy trade with known costs on a given date. Creates the Broker
// account and position as a side-effect.
async function seedBuy(
  productId: string,
  opts?: {
    ticker?: string;
    date?: string;
    quantity?: string;
    grossPrice?: string;
    brokerage?: string;
    b3Fees?: string;
  },
) {
  const ticker = opts?.ticker ?? "LFTS11";
  const date = opts?.date ?? "2025-01-02";
  await setAssetPrice({ ticker, businessDate: date, closePrice: opts?.grossPrice ?? "100" });
  return registerTrade({
    productId,
    ticker,
    side: "buy",
    quantity: opts?.quantity ?? "50",
    grossPrice: opts?.grossPrice ?? "100",
    brokerage: opts?.brokerage ?? "10",
    b3Fees: opts?.b3Fees ?? "5",
    tradeBusinessDate: date,
  });
}

describe("40 — admin trade cost editing", () => {
  let admin: Awaited<ReturnType<typeof seedOperator>>;
  let viewer: Awaited<ReturnType<typeof seedOperator>>;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-28");
    admin = await seedOperator({ role: "admin" });
    viewer = await seedOperator({ role: "viewer" });
  });

  afterEach(() => {
    setEditFailAfterWritesForTests(false);
    setConfiguredProductIdForTests(null);
  });

  // ── T1: happy path — Δ > 0, all effects applied ─────────────────────────
  it("T1: applies a positive Δ across trade, movement, position, cash and audit", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id, { brokerage: "0", b3Fees: "0" });

    const posBefore = (
      await db
        .select()
        .from(assetPositions)
        .where(eq(assetPositions.assetId, tr.assetId))
    )[0]!;
    const broker = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;
    const brokerBefore = D(broker.currentBalance);

    // Costs were zero when the operation was registered. The brokerage note
    // arrives later with brokerage 20 and emoluments 5: Δ = 25.
    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "corrigir corretagem", brokerage: "20", emoluments: "5" });

    expect(res.status).toBe(200);
    expect(res.body.adjustment.deltaCost).toBe("25.00");

    // trade updated
    const t = (await db.select().from(trades).where(eq(trades.id, tr.id)))[0]!;
    expect(t.brokerage).toBe("20.00");
    expect(t.emoluments).toBe("5.00");
    expect(t.b3Fees).toBe("0.00");

    // exactly one asset movement, costsTotal = 25
    const mvs = await db.select().from(assetMovements).where(eq(assetMovements.tradeId, tr.id));
    expect(mvs).toHaveLength(1);
    expect(D(mvs[0]!.costsTotal!).toFixed(2)).toBe("25.00");

    // position avgCost = old + Δ/qty ; quantity unchanged
    const posAfter = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, tr.assetId))
    )[0]!;
    expect(posAfter.quantity).toBe(posBefore.quantity);
    const expectedAvg = D(posBefore.avgCost).plus(D("25").div(D(posBefore.quantity)));
    expect(D(posAfter.avgCost).toFixed(8)).toBe(expectedAvg.toFixed(8));
    expect(res.body.adjustment.newAvgCost).toBe(expectedAvg.toFixed(8));

    // cash movement amount = -Δ, broker balance decreased by Δ
    const cms = await db
      .select()
      .from(cashMovements)
      .where(and(eq(cashMovements.relatedEntityId, tr.id), eq(cashMovements.reason, "trade_cost_adjustment")));
    expect(cms).toHaveLength(1);
    expect(D(cms[0]!.amount).toFixed(2)).toBe("-25.00");
    expect(cms[0]!.relatedEntityType).toBe("trade");
    expect(cms[0]!.businessDate).toBe("2025-01-02");
    expect(cms[0]!.createdBy).toBe(admin.email);
    const brokerAfter = (await db.select().from(cashAccounts).where(eq(cashAccounts.id, broker.id)))[0]!;
    expect(D(brokerAfter.currentBalance).toFixed(2)).toBe(brokerBefore.minus(D("25")).toFixed(2));
    expect(res.body.adjustment.newBrokerBalance).toBe(brokerBefore.minus(D("25")).toFixed(2));

    // audit
    const audits = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, tr.id), eq(auditEvents.action, "trade.costs_edited")));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.reason).toBe("corrigir corretagem");
    expect(audits[0]!.actor).toBe(admin.email);
    expect(audits[0]!.before).toBeTruthy();
    expect(audits[0]!.after).toBeTruthy();
  });

  // ── T2: negative Δ ────────────────────────────────────────────────────────
  it("T2: applies a negative Δ (costs reduced) and credits broker", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id); // old cost 15
    const broker = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;
    const before = D(broker.currentBalance);

    // brokerage 0, b3 0 → newTotal 0, Δ = -15
    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "estorno de custos", brokerage: "0", b3Fees: "0" });

    expect(res.status).toBe(200);
    expect(res.body.adjustment.deltaCost).toBe("-15.00");
    const cms = await db
      .select()
      .from(cashMovements)
      .where(and(eq(cashMovements.relatedEntityId, tr.id), eq(cashMovements.reason, "trade_cost_adjustment")));
    expect(D(cms[0]!.amount).toFixed(2)).toBe("15.00"); // -Δ = +15
    const brokerAfter = (await db.select().from(cashAccounts).where(eq(cashAccounts.id, broker.id)))[0]!;
    expect(D(brokerAfter.currentBalance).toFixed(2)).toBe(before.plus(D("15")).toFixed(2));
  });

  // ── T3: Δ = 0 → no cash movement, balance unchanged ──────────────────────
  it("T3: updates only the brokerage-note reference when Δ = 0", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id); // brokerage 10 b3 5
    const broker = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;
    const before = D(broker.currentBalance);

    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "vincular nota recebida", brokerageNoteRef: "NOTA-123" });

    expect(res.status).toBe(200);
    expect(res.body.adjustment.deltaCost).toBe("0.00");
    const updatedTrade = (
      await db.select().from(trades).where(eq(trades.id, tr.id))
    )[0]!;
    expect(updatedTrade.brokerageNoteRef).toBe("NOTA-123");
    const cms = await db
      .select()
      .from(cashMovements)
      .where(and(eq(cashMovements.relatedEntityId, tr.id), eq(cashMovements.reason, "trade_cost_adjustment")));
    expect(cms).toHaveLength(0);
    const brokerAfter = (await db.select().from(cashAccounts).where(eq(cashAccounts.id, broker.id)))[0]!;
    expect(D(brokerAfter.currentBalance).toFixed(2)).toBe(before.toFixed(2));
    expect(res.body.adjustment.newBrokerBalance).toBe(before.toFixed(2));
  });

  // ── T4: strict body validation ───────────────────────────────────────────
  it("T4: rejects protected fields, unknown fields, empty reason and no editable field", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id);

    // reason missing / empty
    let res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ brokerage: "1" });
    expect(res.status).toBe(400);

    res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "   ", brokerage: "1" });
    expect(res.status).toBe(400);

    // protected fields
    for (const bad of [
      { quantity: "1" },
      { grossPrice: "1" },
      { side: "sell" },
      { ticker: "XPTO" },
      { tradeBusinessDate: "2025-01-03" },
      { productId: product.id },
      { fundedByPendingInvestmentId: null },
    ]) {
      res = await request(app)
        .patch(`/api/trades/${tr.id}`)
        .set(admin.authHeader)
        .send({ reason: "x", brokerage: "1", ...bad });
      expect(res.status).toBe(400);
    }

    // unknown field
    res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "1", bogus: "1" });
    expect(res.status).toBe(400);

    // only reason, no editable field
    res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "só reason" });
    expect(res.status).toBe(400);

    // negative decimal
    res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "-1" });
    expect(res.status).toBe(400);

    res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "1.001" });
    expect(res.status).toBe(400);

    res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "1000000000000000000.00" });
    expect(res.status).toBe(400);

    const unchanged = (
      await db.select().from(trades).where(eq(trades.id, tr.id))
    )[0]!;
    expect(unchanged.brokerage).toBe("10.00");
    const adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, tr.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(0);
  });

  // ── T5: irrf only allowed on sell ────────────────────────────────────────
  it("T5: irrf on a buy trade is 400; irrf on a sell trade is accepted", async () => {
    const product = await baseSetup();
    // Build a position, then a sell.
    await seedBuy(product.id, { quantity: "100", date: "2025-01-02" });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-03", closePrice: "100" });
    const sell = await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "sell",
      quantity: "10",
      grossPrice: "100",
      brokerage: "2",
      irrf: "0",
      tradeBusinessDate: "2025-01-03",
    });
    const buy = (
      await db.select().from(trades).where(and(eq(trades.productId, product.id), eq(trades.side, "buy")))
    )[0]!;

    // buy + irrf → 400
    let res = await request(app)
      .patch(`/api/trades/${buy.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", irrf: "1" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("irrf_not_allowed");

    const broker = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;
    const brokerBefore = D(broker.currentBalance);

    // sell + irrf → 200; IRRF does not affect asset cost but debits Broker cash
    res = await request(app)
      .patch(`/api/trades/${sell.id}`)
      .set(admin.authHeader)
      .send({ reason: "ajustar irrf", irrf: "3" });
    expect(res.status).toBe(200);
    // Asset cost Δ remains zero because IRRF is not part of cost basis.
    expect(res.body.adjustment.deltaCost).toBe("0.00");
    expect(res.body.adjustment.newBrokerBalance).toBe(
      brokerBefore.minus(D("3")).toFixed(2),
    );
    const t = (await db.select().from(trades).where(eq(trades.id, sell.id)))[0]!;
    expect(t.irrf).toBe("3.00");
    const adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, sell.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]!.amount).toBe("-3.00");
    const brokerAfter = (
      await db.select().from(cashAccounts).where(eq(cashAccounts.id, broker.id))
    )[0]!;
    expect(brokerAfter.currentBalance).toBe(brokerBefore.minus(D("3")).toFixed(2));
  });

  it("reconciles a legacy sell whose persisted IRRF was never debited", async () => {
    const product = await baseSetup();
    await seedBuy(product.id, { quantity: "100", date: "2025-01-02" });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-03", closePrice: "100" });
    const sell = await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "sell",
      quantity: "10",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-03",
    });
    const broker = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;

    // Simulate the former production behavior: all costs were persisted, but
    // only the non-IRRF portion was debited from Broker.
    await db
      .update(trades)
      .set({
        brokerage: "4.50",
        b3Fees: "0.24",
        emoluments: "0.05",
        taxes: "0.46",
        depositoryFees: "0.02",
        irrf: "13.33",
      })
      .where(eq(trades.id, sell.id));
    await db
      .update(assetMovements)
      .set({ costsTotal: "5.27" })
      .where(eq(assetMovements.tradeId, sell.id));
    await db.insert(cashMovements).values({
      productId: product.id,
      accountId: broker.id,
      amount: "-5.27",
      reason: "trade_cost_adjustment",
      relatedEntityType: "trade",
      relatedEntityId: sell.id,
      businessDate: "2025-01-03",
      createdBy: "legacy-test",
    });
    const legacyBalance = D(broker.currentBalance).minus(D("5.27"));
    await db
      .update(cashAccounts)
      .set({ currentBalance: legacyBalance.toFixed(2) })
      .where(eq(cashAccounts.id, broker.id));

    const listBefore = await request(app)
      .get(`/api/trades?productId=${product.id}`)
      .set(admin.authHeader);
    expect(listBefore.status).toBe(200);
    const listedSell = listBefore.body.items.find(
      (item: { id: string }) => item.id === sell.id,
    );
    expect(listedSell.pendingBrokerCashAdjustment).toBe("-13.33");

    let res = await request(app)
      .patch(`/api/trades/${sell.id}`)
      .set(admin.authHeader)
      .send({ reason: "reconciliar irrf já informado", irrf: "13.33" });
    expect(res.status).toBe(200);
    expect(res.body.adjustment.deltaCost).toBe("0.00");
    expect(res.body.adjustment.newBrokerBalance).toBe(
      legacyBalance.minus(D("13.33")).toFixed(2),
    );

    const balanceAfterRepair = (
      await db.select().from(cashAccounts).where(eq(cashAccounts.id, broker.id))
    )[0]!;
    expect(balanceAfterRepair.currentBalance).toBe(
      legacyBalance.minus(D("13.33")).toFixed(2),
    );
    let adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, sell.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(2);
    expect(
      adjustments.reduce((total, movement) => total.plus(D(movement.amount)), D("0")).toFixed(2),
    ).toBe("-18.60");

    // Repeating the same edit is safe: the missing debit was already repaired.
    res = await request(app)
      .patch(`/api/trades/${sell.id}`)
      .set(admin.authHeader)
      .send({ reason: "confirmar reconciliação", irrf: "13.33" });
    expect(res.status).toBe(200);
    expect(res.body.adjustment.newBrokerBalance).toBe(
      legacyBalance.minus(D("13.33")).toFixed(2),
    );
    adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, sell.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(2);
  });

  it("edits costs and IRRF on a sale that reduced the position to zero", async () => {
    const product = await baseSetup();
    await seedBuy(product.id, { quantity: "10", date: "2025-01-02" });
    await setAssetPrice({
      ticker: "LFTS11",
      businessDate: "2025-01-03",
      closePrice: "100",
    });
    const sell = await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "sell",
      quantity: "10",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-03",
    });
    const positionBefore = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, sell.assetId))
    )[0]!;
    expect(positionBefore.quantity).toBe("0.00000000");
    const brokerBefore = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;

    const response = await request(app)
      .patch(`/api/trades/${sell.id}`)
      .set(admin.authHeader)
      .send({
        reason: "custos da venda final",
        brokerage: "5.00",
        irrf: "3.00",
      });

    expect(response.status).toBe(200);
    expect(response.body.adjustment.newAvgCost).toBe(positionBefore.avgCost);
    expect(response.body.adjustment.newBrokerBalance).toBe(
      D(brokerBefore.currentBalance).minus("8.00").toFixed(2),
    );
    const positionAfter = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, sell.assetId))
    )[0]!;
    expect(positionAfter.quantity).toBe(positionBefore.quantity);
    expect(positionAfter.avgCost).toBe(positionBefore.avgCost);
    const adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, sell.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]!.amount).toBe("-8.00");
  });

  it("keeps average cost unchanged when editing a sale with remaining position", async () => {
    const product = await baseSetup();
    await seedBuy(product.id, { quantity: "100", date: "2025-01-02" });
    await setAssetPrice({
      ticker: "LFTS11",
      businessDate: "2025-01-03",
      closePrice: "100",
    });
    const sell = await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "sell",
      quantity: "10",
      grossPrice: "100",
      brokerage: "2.00",
      tradeBusinessDate: "2025-01-03",
    });
    const positionBefore = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, sell.assetId))
    )[0]!;

    const response = await request(app)
      .patch(`/api/trades/${sell.id}`)
      .set(admin.authHeader)
      .send({ reason: "ajustar corretagem da venda", brokerage: "4.00" });

    expect(response.status).toBe(200);
    const positionAfter = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, sell.assetId))
    )[0]!;
    expect(positionAfter.quantity).toBe(positionBefore.quantity);
    expect(positionAfter.avgCost).toBe(positionBefore.avgCost);
    expect(response.body.adjustment.newAvgCost).toBe(positionBefore.avgCost);
  });

  it("registers sell IRRF in Broker cash and a same-value edit is idempotent", async () => {
    const product = await baseSetup();
    await seedBuy(product.id, { quantity: "100", date: "2025-01-02" });
    await setAssetPrice({
      ticker: "LFTS11",
      businessDate: "2025-01-03",
      closePrice: "100",
    });
    const brokerBefore = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;

    const sell = await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "sell",
      quantity: "10",
      grossPrice: "100",
      brokerage: "2.00",
      irrf: "3.00",
      tradeBusinessDate: "2025-01-03",
    });
    const brokerAfterRegistration = (
      await db.select().from(cashAccounts).where(eq(cashAccounts.id, brokerBefore.id))
    )[0]!;
    expect(brokerAfterRegistration.currentBalance).toBe(
      D(brokerBefore.currentBalance).plus("995.00").toFixed(2),
    );
    const saleMovement = (
      await db
        .select()
        .from(cashMovements)
        .where(
          and(
            eq(cashMovements.relatedEntityId, sell.id),
            eq(cashMovements.reason, "trade_sell"),
          ),
        )
    )[0]!;
    expect(saleMovement.amount).toBe("995.00");

    const response = await request(app)
      .patch(`/api/trades/${sell.id}`)
      .set(admin.authHeader)
      .send({
        reason: "confirmar valores registrados",
        brokerage: "2.00",
        irrf: "3.00",
      });
    expect(response.status).toBe(200);
    expect(response.body.adjustment.newBrokerBalance).toBe(
      brokerAfterRegistration.currentBalance,
    );
    const adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, sell.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(0);
  });

  // ── T6: guard b — day already closed ─────────────────────────────────────
  it("T6: editing a trade on an already-closed date returns 409", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id, { date: "2025-01-02" });
    const r = await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-02" });
    expect(r.status).toBe("closed");

    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "99" });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(BLOCK.dayClosed);
    const unchanged = (
      await db.select().from(trades).where(eq(trades.id, tr.id))
    )[0]!;
    expect(unchanged.brokerage).toBe("10.00");
  });

  it("rejects a trade linked to a pending investment without writing anything", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id);
    await db
      .update(trades)
      .set({
        fundedByPendingInvestmentId:
          "11111111-1111-4111-8111-111111111111",
      })
      .where(eq(trades.id, tr.id));

    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "99" });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(BLOCK.pendingInvestment);
    const unchanged = (
      await db.select().from(trades).where(eq(trades.id, tr.id))
    )[0]!;
    expect(unchanged.brokerage).toBe("10.00");
    const adjustments = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, tr.id),
          eq(cashMovements.reason, "trade_cost_adjustment"),
        ),
      );
    expect(adjustments).toHaveLength(0);
  });

  // ── T7: guard d — later trades on same asset ─────────────────────────────
  it("T7: editing a trade with later trades on the same asset returns 409", async () => {
    const product = await baseSetup();
    const first = await seedBuy(product.id, { date: "2025-01-02" });
    await seedBuy(product.id, { date: "2025-01-06" }); // later trade, same ticker

    const res = await request(app)
      .patch(`/api/trades/${first.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "99" });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(BLOCK.laterTrades);
    const unchanged = (
      await db.select().from(trades).where(eq(trades.id, first.id))
    )[0]!;
    expect(unchanged.brokerage).toBe("10.00");
  });

  // ── T8: rollback — failure after all writes leaves nothing changed ───────
  it("T8: a failure after intermediate writes rolls back trade, movement, position, cash and audit", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id);

    const beforeTrade = (await db.select().from(trades).where(eq(trades.id, tr.id)))[0]!;
    const beforeMv = (await db.select().from(assetMovements).where(eq(assetMovements.tradeId, tr.id)))[0]!;
    const beforePos = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, tr.assetId))
    )[0]!;
    const broker = (
      await db
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.name, "Broker")))
    )[0]!;
    const beforeBrokerBalance = broker.currentBalance;

    // Force a throw AFTER every write (including the audit insert).
    setEditFailAfterWritesForTests(true);
    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "vai falhar", brokerage: "999" }); // Δ = 984, nonzero → cash writes happen
    expect(res.status).toBe(500);

    // Nothing changed anywhere.
    const afterTrade = (await db.select().from(trades).where(eq(trades.id, tr.id)))[0]!;
    expect(afterTrade.brokerage).toBe(beforeTrade.brokerage);

    const afterMv = (await db.select().from(assetMovements).where(eq(assetMovements.tradeId, tr.id)))[0]!;
    expect(afterMv.costsTotal).toBe(beforeMv.costsTotal);

    const afterPos = (
      await db.select().from(assetPositions).where(eq(assetPositions.assetId, tr.assetId))
    )[0]!;
    expect(afterPos.avgCost).toBe(beforePos.avgCost);

    const cms = await db
      .select()
      .from(cashMovements)
      .where(and(eq(cashMovements.relatedEntityId, tr.id), eq(cashMovements.reason, "trade_cost_adjustment")));
    expect(cms).toHaveLength(0);

    const afterBroker = (await db.select().from(cashAccounts).where(eq(cashAccounts.id, broker.id)))[0]!;
    expect(afterBroker.currentBalance).toBe(beforeBrokerBalance);

    const audits = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, tr.id), eq(auditEvents.action, "trade.costs_edited")));
    expect(audits).toHaveLength(0);
  });

  // ── T9: authz ────────────────────────────────────────────────────────────
  it("T9: viewer gets 403", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id);
    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(viewer.authHeader)
      .send({ reason: "x", brokerage: "1" });
    expect(res.status).toBe(403);
    const unchanged = (
      await db.select().from(trades).where(eq(trades.id, tr.id))
    )[0]!;
    expect(unchanged.brokerage).toBe("10.00");
  });

  // ── Product divergence — trade belongs to another configured product ─────
  it("returns 409 when the trade's product differs from the configured one", async () => {
    const product = await baseSetup();
    const tr = await seedBuy(product.id);
    // Point the configured product elsewhere so trade.productId diverges.
    setConfiguredProductIdForTests("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    const res = await request(app)
      .patch(`/api/trades/${tr.id}`)
      .set(admin.authHeader)
      .send({ reason: "x", brokerage: "1" });
    // Route-level product config guard is not applied here (no productId in
    // body); the service compares trade.productId to the configured id → 409.
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("product_mismatch");
  });

  // ── canEdit / editBlockedReason enrichment on the list endpoint ──────────
  it("enriches GET /api/trades with canEdit / editBlockedReason and hides funding", async () => {
    const product = await baseSetup();
    const first = await seedBuy(product.id, { date: "2025-01-02", ticker: "LFTS11" });
    await seedBuy(product.id, { date: "2025-01-06", ticker: "LFTS11" }); // later → blocks first
    await seedBuy(product.id, { date: "2025-01-02", ticker: "IMAB11" }); // editable

    const res = await request(app)
      .get(`/api/trades?productId=${product.id}`)
      .set(admin.authHeader);
    expect(res.status).toBe(200);

    const byId = new Map<string, any>(res.body.items.map((i: any) => [i.id, i]));
    // funding must never be exposed
    for (const item of res.body.items) {
      expect(item).not.toHaveProperty("fundedByPendingInvestmentId");
      expect(item).toHaveProperty("canEdit");
      expect(item).toHaveProperty("editBlockedReason");
    }
    // first LFTS11 blocked by later trades
    expect(byId.get(first.id).canEdit).toBe(false);
    expect(byId.get(first.id).editBlockedReason).toBe(BLOCK.laterTrades);

    // the later LFTS11 and IMAB11 are editable
    const editable = res.body.items.filter((i: any) => i.canEdit);
    expect(editable.length).toBe(2);
    for (const e of editable) expect(e.editBlockedReason).toBeNull();
  });
});
