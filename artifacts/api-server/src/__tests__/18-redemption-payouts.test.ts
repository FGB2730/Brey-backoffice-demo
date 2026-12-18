import { describe, it, expect, beforeEach } from "vitest";
import {
  db,
  navSnapshots,
  cotaHistory,
  dailyClosings,
  unitLedger,
  redemptionPayables,
  fxPartnerPayouts,
  cashAccounts,
  cashMovements,
  auditEvents,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import { runAndPersistClosing } from "../services/closing";
import {
  transitionPayout,
  PayoutTransitionError,
  listPayouts,
} from "../services/redemption-payouts";

// Build a scenario where one redemption cotizes on 2025-01-06 and is payable
// the next business day. After closing 2025-01-06, exactly one payable and
// one seeded payout exist.
async function seedSceneWithPayout() {
  const product = await seedProduct();
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-02",
    openingUnitsOutstanding: "1000",
    openingPostBatchEconomicNav: "1000.00",
    cashAmount: "1000.00",
    userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
  });
  // Redemption registered Friday 2025-01-03 → cotization Monday 2025-01-06 →
  // payment Tuesday 2025-01-07.
  await registerEvent({
    productId: product.id,
    kind: "redemption",
    externalEventId: "red-1",
    fxPartnerUserId: "u-1",
    units: "100",
    receivedAtUtc: "2025-01-03T15:00:00Z",
  });
  await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });
  const [payable] = await db
    .select()
    .from(redemptionPayables)
    .where(eq(redemptionPayables.productId, product.id))
    .limit(1);
  const [payout] = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.productId, product.id))
    .limit(1);
  const [account] = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, product.id))
    .limit(1);
  if (!payable || !payout || !account) throw new Error("seed scene incomplete");
  return { product, payable, payout, account };
}

async function snapshotInvariants(productId: string) {
  const snaps = await db.select().from(navSnapshots).where(eq(navSnapshots.productId, productId));
  const cota = await db.select().from(cotaHistory).where(eq(cotaHistory.productId, productId));
  const closings = await db
    .select()
    .from(dailyClosings)
    .where(eq(dailyClosings.productId, productId));
  const ledger = await db.select().from(unitLedger).where(eq(unitLedger.productId, productId));
  return { snaps, cota, closings, ledger };
}

const ADMIN = { operatorRole: "admin", operatorActor: "admin@test" };

describe("18 — Redemption payouts: state machine + cota invariance", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("1. closing seeds exactly one payout per payable, status=ready_to_send", async () => {
    const { product, payable, payout } = await seedSceneWithPayout();
    const list = await listPayouts(product.id);
    expect(list.length).toBe(1);
    expect(payout.redemptionPayableId).toBe(payable.id);
    expect(payout.status).toBe("ready_to_send");
    expect(payout.brlAmount).toBe(payable.brlAmount);
    expect(payout.expectedPaymentBusinessDate).toBe("2025-01-07");
  });

  it("2. happy path ready → sent → processing → paid → reconciled", async () => {
    const { payout, account } = await seedSceneWithPayout();
    const sent = await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "s-1",
      externalRef: "UP-123",
      ...ADMIN,
    });
    expect(sent.payout.status).toBe("sent_to_fx_partner");
    expect(sent.payout.externalRef).toBe("UP-123");
    expect(sent.payable.status).toBe("payment_in_progress");

    const proc = await transitionPayout({
      payoutId: payout.id,
      toStatus: "processing",
      clientSubmissionId: "s-2",
      ...ADMIN,
    });
    expect(proc.payout.status).toBe("processing");

    const paid = await transitionPayout({
      payoutId: payout.id,
      toStatus: "paid",
      clientSubmissionId: "s-3",
      cashAccountId: account.id,
      bankRef: "PIX-RECEIPT-AAA",
      ...ADMIN,
    });
    expect(paid.payout.status).toBe("paid");
    expect(paid.payable.status).toBe("paid");
    expect(paid.payout.cashMovementId).not.toBeNull();

    const rec = await transitionPayout({
      payoutId: payout.id,
      toStatus: "reconciled",
      clientSubmissionId: "s-4",
      reconciliationReference: "PIX-RECEIPT-AAA",
      ...ADMIN,
    });
    expect(rec.payout.status).toBe("reconciled");
    expect(rec.payable.status).toBe("reconciled");
  });

  it("3. cota/NAV/units invariant across the FULL lifecycle", async () => {
    const { product, payout, account } = await seedSceneWithPayout();
    const before = await snapshotInvariants(product.id);

    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "i-1",
      externalRef: "UP-1",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "processing",
      clientSubmissionId: "i-2",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "paid",
      clientSubmissionId: "i-3",
      cashAccountId: account.id,
      bankRef: "B-1",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "reconciled",
      clientSubmissionId: "i-4",
      reconciliationReference: "B-1",
      ...ADMIN,
    });

    const after = await snapshotInvariants(product.id);
    expect(after.snaps).toEqual(before.snaps);
    expect(after.cota).toEqual(before.cota);
    expect(after.closings).toEqual(before.closings);
    expect(after.ledger).toEqual(before.ledger);
  });

  it("4. paying debits cash by EXACTLY payable.brlAmount", async () => {
    const { payout, account, payable } = await seedSceneWithPayout();
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "p-1",
      externalRef: "X",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "processing",
      clientSubmissionId: "p-2",
      ...ADMIN,
    });
    const [acctBefore] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.id, account.id));
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "paid",
      clientSubmissionId: "p-3",
      cashAccountId: account.id,
      bankRef: "R-1",
      ...ADMIN,
    });
    const [acctAfter] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.id, account.id));
    const delta = Number(acctBefore!.currentBalance) - Number(acctAfter!.currentBalance);
    expect(delta.toFixed(2)).toBe(Number(payable.brlAmount).toFixed(2));

    const mvs = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityType, "redemption_payout"),
          eq(cashMovements.relatedEntityId, payout.id),
        ),
      );
    expect(mvs.length).toBe(1);
    expect(mvs[0]!.amount).toBe(`-${payable.brlAmount}`);
  });

  it("5. amount mismatch is rejected unless forceAmountOverride + justification", async () => {
    const { payout, account, payable } = await seedSceneWithPayout();
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "m-1",
      externalRef: "X",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "processing",
      clientSubmissionId: "m-2",
      ...ADMIN,
    });
    const wrongAmt = (Number(payable.brlAmount) - 0.01).toFixed(2);

    // Without override → rejected.
    await expect(
      transitionPayout({
        payoutId: payout.id,
        toStatus: "paid",
        clientSubmissionId: "m-3",
        cashAccountId: account.id,
        paidAmountBrl: wrongAmt,
        bankRef: "R",
        ...ADMIN,
      }),
    ).rejects.toBeInstanceOf(PayoutTransitionError);

    // With override + justification → payable STAYS in payment_in_progress.
    const r = await transitionPayout({
      payoutId: payout.id,
      toStatus: "paid",
      clientSubmissionId: "m-4",
      cashAccountId: account.id,
      paidAmountBrl: wrongAmt,
      bankRef: "R",
      forceAmountOverride: true,
      justification: "operador autorizou diferença de R$0,01",
      ...ADMIN,
    });
    expect(r.payout.status).toBe("paid");
    expect(r.payable.status).toBe("payment_in_progress");
    expect(r.warning).toBeTruthy();
  });

  it("6. reconcile requires bankRef==reconciliationReference unless forceReconcile", async () => {
    const { payout, account } = await seedSceneWithPayout();
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "rc-1",
      externalRef: "X",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "processing",
      clientSubmissionId: "rc-2",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "paid",
      clientSubmissionId: "rc-3",
      cashAccountId: account.id,
      bankRef: "BANK-AAA",
      ...ADMIN,
    });

    await expect(
      transitionPayout({
        payoutId: payout.id,
        toStatus: "reconciled",
        clientSubmissionId: "rc-4",
        reconciliationReference: "OTHER-REF",
        ...ADMIN,
      }),
    ).rejects.toMatchObject({ code: "reconciliation_mismatch" });

    const ok = await transitionPayout({
      payoutId: payout.id,
      toStatus: "reconciled",
      clientSubmissionId: "rc-5",
      reconciliationReference: "OTHER-REF",
      forceReconcile: true,
      justification: "extrato veio com referência diferente",
      ...ADMIN,
    });
    expect(ok.payout.status).toBe("reconciled");
    expect(ok.warning).toBeTruthy();
  });

  it("7. invalid transitions are rejected (e.g., ready → paid)", async () => {
    const { payout, account } = await seedSceneWithPayout();
    await expect(
      transitionPayout({
        payoutId: payout.id,
        toStatus: "paid",
        clientSubmissionId: "bad-1",
        cashAccountId: account.id,
        ...ADMIN,
      }),
    ).rejects.toMatchObject({ code: "invalid_transition" });
  });

  it("8. non-admin role rejected (403)", async () => {
    const { payout } = await seedSceneWithPayout();
    await expect(
      transitionPayout({
        payoutId: payout.id,
        toStatus: "sent_to_fx_partner",
        clientSubmissionId: "role-1",
        externalRef: "X",
        operatorRole: "operator",
        operatorActor: "op",
      }),
    ).rejects.toMatchObject({ code: "forbidden_role", httpStatus: 403 });
  });

  it("9. duplicate clientSubmissionId returns prior result (idempotent)", async () => {
    const { payout } = await seedSceneWithPayout();
    const r1 = await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "dup-1",
      externalRef: "UP-AA",
      ...ADMIN,
    });
    const r2 = await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "dup-1",
      externalRef: "UP-BB",
      ...ADMIN,
    });
    expect(r1.duplicate).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.payout.id).toBe(r1.payout.id);
    expect(r2.payout.externalRef).toBe("UP-AA");
  });

  it("10. cancel from ready_to_send is terminal; does NOT restore units", async () => {
    const { product, payout } = await seedSceneWithPayout();
    const ledgerBefore = await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, product.id));

    const r = await transitionPayout({
      payoutId: payout.id,
      toStatus: "cancelled",
      clientSubmissionId: "c-1",
      cancelledReason: "operacional",
      ...ADMIN,
    });
    expect(r.payout.status).toBe("cancelled");

    const ledgerAfter = await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, product.id));
    expect(ledgerAfter).toEqual(ledgerBefore);

    await expect(
      transitionPayout({
        payoutId: payout.id,
        toStatus: "ready_to_send",
        clientSubmissionId: "c-2",
        ...ADMIN,
      }),
    ).rejects.toMatchObject({ code: "invalid_transition" });
  });

  it("11. failed → ready_to_send retry path works", async () => {
    const { payout } = await seedSceneWithPayout();
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "f-1",
      externalRef: "X",
      ...ADMIN,
    });
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "failed",
      clientSubmissionId: "f-2",
      failedReason: "PIX rejected",
      ...ADMIN,
    });
    const r = await transitionPayout({
      payoutId: payout.id,
      toStatus: "ready_to_send",
      clientSubmissionId: "f-3",
      ...ADMIN,
    });
    expect(r.payout.status).toBe("ready_to_send");
  });

  it("12. each transition emits exactly one audit_events row", async () => {
    const { payout } = await seedSceneWithPayout();
    await transitionPayout({
      payoutId: payout.id,
      toStatus: "sent_to_fx_partner",
      clientSubmissionId: "a-1",
      externalRef: "X",
      ...ADMIN,
    });
    const audits = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, "redemption_payout"),
          eq(auditEvents.entityId, payout.id),
        ),
      );
    expect(audits.length).toBe(1);
    expect(audits[0]!.action).toBe("redemption_payout.ready_to_send_to_sent_to_fx_partner");
  });
});
