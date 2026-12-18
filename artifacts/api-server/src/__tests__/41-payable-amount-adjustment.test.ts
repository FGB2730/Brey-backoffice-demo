import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  auditEvents,
  cashAccounts,
  cashMovements,
  cotaHistory,
  dailyClosings,
  db,
  navSnapshots,
  redemptionPayables,
  fxPartnerPayouts,
  unitLedger,
} from "@workspace/db";
import app from "../app";
import {
  seedCalendar,
  seedOpeningBalance,
  seedProduct,
  truncateAll,
} from "./helpers";
import {
  installTestAuthResolver,
  seedOperator,
  type SeededOperator,
} from "./auth-helpers";
import { registerEvent } from "../services/events";
import { runAndPersistClosing } from "../services/closing";
import {
  setPayableAdjustmentFailAfterUpdatesForTests,
  transitionPayout,
} from "../services/redemption-payouts";
import { setFxPartnerFetchForTests } from "../services/fxPartnerClaimPay";

installTestAuthResolver();

async function seedScene() {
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
    externalEventId: "txn-adjust-1",
    fxPartnerUserId: "u-1",
    units: "100",
    receivedAtUtc: "2025-01-03T15:00:00Z",
    source: "fx-partner",
  });
  await runAndPersistClosing({
    productId: product.id,
    businessDate: "2025-01-06",
  });
  const [payable] = await db
    .select()
    .from(redemptionPayables)
    .where(eq(redemptionPayables.productId, product.id));
  const [payout] = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.productId, product.id));
  const [account] = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, product.id));
  if (!payable || !payout || !account) throw new Error("seed scene incomplete");
  return { product, payable, payout, account };
}

async function economicSnapshot(productId: string) {
  return {
    nav: await db
      .select()
      .from(navSnapshots)
      .where(eq(navSnapshots.productId, productId)),
    cota: await db
      .select()
      .from(cotaHistory)
      .where(eq(cotaHistory.productId, productId)),
    closings: await db
      .select()
      .from(dailyClosings)
      .where(eq(dailyClosings.productId, productId)),
    units: await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, productId)),
  };
}

describe("41 — controlled redemption payable amount adjustment", () => {
  let admin: SeededOperator;
  let viewer: SeededOperator;
  const originalMode = process.env.FX_PARTNER_PAYOUT_MODE;
  const originalKey = process.env.FX_PARTNER_API_KEY;
  const originalBaseUrl = process.env.FX_PARTNER_API_BASE_URL;

  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
    viewer = await seedOperator({ role: "viewer" });
  });

  afterEach(() => {
    setPayableAdjustmentFailAfterUpdatesForTests(false);
    setFxPartnerFetchForTests(null);
    if (originalMode === undefined) delete process.env.FX_PARTNER_PAYOUT_MODE;
    else process.env.FX_PARTNER_PAYOUT_MODE = originalMode;
    if (originalKey === undefined) delete process.env.FX_PARTNER_API_KEY;
    else process.env.FX_PARTNER_API_KEY = originalKey;
    if (originalBaseUrl === undefined) delete process.env.FX_PARTNER_API_BASE_URL;
    else process.env.FX_PARTNER_API_BASE_URL = originalBaseUrl;
  });

  it("reduces payable and payout atomically, audits full rows and changes no cash or closing data", async () => {
    const { product, payable, payout } = await seedScene();
    const economicBefore = await economicSnapshot(product.id);
    const cashBefore = await db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.productId, product.id));
    const accountsBefore = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.productId, product.id));

    const response = await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({
        newAmountBrl: "90.00",
        reason: "repassar IRRF realizado na liquidação",
      });

    expect(response.status).toBe(200);
    expect(response.body.payable.brlAmount).toBe("90.00");
    expect(response.body.payout.brlAmount).toBe("90.00");
    const [payableAfter] = await db
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.id, payable.id));
    const [payoutAfter] = await db
      .select()
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.id, payout.id));
    expect(payableAfter!.brlAmount).toBe("90.00");
    expect(payoutAfter!.brlAmount).toBe("90.00");

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, payable.id),
          eq(auditEvents.action, "payable_amount_adjusted"),
        ),
      );
    expect(audit).toBeTruthy();
    expect(audit!.actor).toBe(admin.email);
    expect(audit!.reason).toBe("repassar IRRF realizado na liquidação");
    expect((audit!.before as { payable: { brlAmount: string } }).payable.brlAmount).toBe(
      payable.brlAmount,
    );
    expect((audit!.before as { payout: { brlAmount: string } }).payout.brlAmount).toBe(
      payout.brlAmount,
    );
    expect((audit!.after as { payable: { brlAmount: string } }).payable.brlAmount).toBe(
      "90.00",
    );
    expect((audit!.after as { payout: { brlAmount: string } }).payout.brlAmount).toBe(
      "90.00",
    );

    expect(await economicSnapshot(product.id)).toEqual(economicBefore);
    const cashAfter = await db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.productId, product.id));
    expect(cashAfter).toEqual(cashBefore);
    const accountsAfter = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.productId, product.id));
    expect(accountsAfter).toEqual(accountsBefore);
  });

  it("rolls back both amounts and audit when the transaction fails after updates", async () => {
    const { payable, payout } = await seedScene();
    setPayableAdjustmentFailAfterUpdatesForTests(true);

    const response = await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "falha forçada" });
    expect(response.status).toBe(500);

    const [payableAfter] = await db
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.id, payable.id));
    const [payoutAfter] = await db
      .select()
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.id, payout.id));
    expect(payableAfter!.brlAmount).toBe(payable.brlAmount);
    expect(payoutAfter!.brlAmount).toBe(payout.brlAmount);
    const audits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "payable_amount_adjusted"));
    expect(audits).toHaveLength(0);
  });

  it("rejects increase, equal, zero, negative and malformed amounts without writes", async () => {
    const { payable, payout } = await seedScene();
    const cases = ["101.00", payable.brlAmount, "0.00", "-1.00", "10", "1.001", "abc"];
    for (const newAmountBrl of cases) {
      const response = await request(app)
        .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
        .set(admin.authHeader)
        .send({ newAmountBrl, reason: "valor inválido" });
      expect(response.status, newAmountBrl).toBe(400);
    }
    const [payableAfter] = await db
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.id, payable.id));
    const [payoutAfter] = await db
      .select()
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.id, payout.id));
    expect(payableAfter!.brlAmount).toBe(payable.brlAmount);
    expect(payoutAfter!.brlAmount).toBe(payout.brlAmount);
    const audits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "payable_amount_adjusted"));
    expect(audits).toHaveLength(0);
  });

  it("returns 409 for a payable outside the configured product", async () => {
    const { payable } = await seedScene();
    await seedProduct({ externalId: "OTHER-PRODUCT" });
    const response = await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "não deve gravar" });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("product_mismatch");
  });

  it("returns 409 when payable is not open or payout is not ready_to_send", async () => {
    let scene = await seedScene();
    await db
      .update(redemptionPayables)
      .set({ status: "payment_in_progress" })
      .where(eq(redemptionPayables.id, scene.payable.id));
    let response = await request(app)
      .post(`/api/redemption-payables/${scene.payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "não deve gravar" });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("payable_not_open");

    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
    scene = await seedScene();
    await db
      .update(fxPartnerPayouts)
      .set({ status: "failed" })
      .where(eq(fxPartnerPayouts.id, scene.payout.id));
    response = await request(app)
      .post(`/api/redemption-payables/${scene.payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "não deve gravar" });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("payout_not_ready");
  });

  it("blocks adjustment after claim_pix_fetched", async () => {
    const { payable, payout } = await seedScene();
    await db.insert(auditEvents).values({
      actor: admin.email,
      entityType: "redemption_payout",
      entityId: payout.id,
      action: "redemption_payout.claim_pix_fetched",
      before: null,
      after: { simulated: true },
      reason: null,
    });
    const response = await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "tarde demais" });
    expect(response.status).toBe(409);
    expect(response.body.message).toBe(
      "Já foi gerado PIX para este pagamento. Ajuste bloqueado para evitar cobrança duplicada.",
    );
  });

  it("claim-pix sends the adjusted amount to FX Partner", async () => {
    const { payable, payout } = await seedScene();
    const outboundBodies: Array<{ transactionId: string; amount: number }> = [];
    process.env.FX_PARTNER_PAYOUT_MODE = "dev";
    process.env.FX_PARTNER_API_KEY = "test-key";
    process.env.FX_PARTNER_API_BASE_URL = "https://fx-partner.example.test";
    setFxPartnerFetchForTests(async (_url, init) => {
      outboundBodies.push(JSON.parse(init.body) as { transactionId: string; amount: number });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: true,
          statusCode: 200,
          data: {
            pixCode: "PIX",
            pixQrCode: null,
            amount: 90,
            finalCryptoAmount: null,
            currency: "BRL",
          },
        }),
      };
    });
    await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "IRRF realizado" })
      .expect(200);

    await request(app)
      .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
      .set(admin.authHeader)
      .send({})
      .expect(200);
    expect(outboundBodies).toEqual([
      { transactionId: "txn-adjust-1", amount: 90 },
    ]);
  });

  it("marks the adjusted payout and payable paid without amount override", async () => {
    const { payable, payout, account } = await seedScene();
    await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(admin.authHeader)
      .send({ newAmountBrl: "90.00", reason: "IRRF realizado" })
      .expect(200);

    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "adjust-paid-1",
      externalRef: "PIX-ADJUSTED",
      operatorRole: "admin",
      operatorActor: admin.email,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "processing",
      clientSubmissionId: "adjust-paid-2",
      operatorRole: "admin",
      operatorActor: admin.email,
    });
    const paid = await transitionPayout({
      payoutId: payout.id,
      toStatus: "paid",
      clientSubmissionId: "adjust-paid-3",
      cashAccountId: account.id,
      bankRef: "PIX-ADJUSTED",
      operatorRole: "admin",
      operatorActor: admin.email,
    });
    expect(paid.payout.status).toBe("paid");
    expect(paid.payable.status).toBe("paid");
    expect(paid.warning).toBeUndefined();
    const [movement] = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityType, "redemption_payout"),
          eq(cashMovements.relatedEntityId, payout.id),
        ),
      );
    expect(movement!.amount).toBe("-90.00");
  });

  it("returns 403 for a viewer and writes nothing", async () => {
    const { payable, payout } = await seedScene();
    const response = await request(app)
      .post(`/api/redemption-payables/${payable.id}/adjust-amount`)
      .set(viewer.authHeader)
      .send({ newAmountBrl: "90.00", reason: "sem permissão" });
    expect(response.status).toBe(403);
    const [payableAfter] = await db
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.id, payable.id));
    const [payoutAfter] = await db
      .select()
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.id, payout.id));
    expect(payableAfter!.brlAmount).toBe(payable.brlAmount);
    expect(payoutAfter!.brlAmount).toBe(payout.brlAmount);
  });
});