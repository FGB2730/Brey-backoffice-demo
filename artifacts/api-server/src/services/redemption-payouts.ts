// Phase 4 — Manual FX Partner payout tracking + redemption payable lifecycle.
//
// The economic obligation (redemption_payable) is created at cotization and
// is IMMUTABLE in this service except for its status pointer:
//   open → payment_in_progress → paid → reconciled
//   open → cancelled (operational; never restores units)
//
// The operational payout (fx_partner_payouts) walks a state machine:
//   ready_to_send → sent_to_fx_partner → processing → paid → reconciled
//   side paths: failed (retryable), cancelled (terminal)
//
// Cota invariance: NONE of these transitions touch nav_snapshots,
// nav_breakdown_lines, cota_history, unit_ledger, fee_provisions, or
// daily_closings. Tests assert it. Marking "paid" creates exactly one
// cash_movements debit; the cents amount equals payable.brlAmount unless
// admin uses forceAmountOverride (which leaves the payable in
// payment_in_progress until manually reconciled).
import {
  db,
  fxPartnerPayouts,
  payoutTransitionIdempotency,
  redemptionPayables,
  cashAccounts,
  cashMovements,
  auditEvents,
  businessCalendar,
} from "@workspace/db";
import { and, eq, sql, desc, inArray } from "drizzle-orm";
import { lockProduct, lockProductDate } from "./locks";
import { todayInBrasilia, nextBusinessDay } from "./liquidity-planning";
import { getConfiguredProductId } from "../middlewares/product-guard";
import { D } from "@workspace/calc";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class PayoutTransitionError extends Error {
  constructor(public code: string, message: string, public httpStatus = 400) {
    super(message);
    this.name = "PayoutTransitionError";
  }
}

export class PayableAmountAdjustmentError extends Error {
  constructor(
    public code: string,
    message: string,
    public httpStatus: number,
  ) {
    super(message);
    this.name = "PayableAmountAdjustmentError";
  }
}

let _failPayableAdjustmentAfterUpdatesForTests = false;

export function setPayableAdjustmentFailAfterUpdatesForTests(on: boolean): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "setPayableAdjustmentFailAfterUpdatesForTests is only available under NODE_ENV=test",
    );
  }
  _failPayableAdjustmentAfterUpdatesForTests = on;
}

const toCents = (s: string): bigint => {
  const m = /^(-?)(\d+)(?:\.(\d{0,2}))?\d*$/.exec((s ?? "0").trim());
  if (!m) throw new PayoutTransitionError("invalid_amount", `invalid numeric: ${s}`);
  const sign = m[1] === "-" ? -1n : 1n;
  return sign * (BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0")));
};
const fromCents = (c: bigint): string => {
  const neg = c < 0n;
  const abs = neg ? -c : c;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
};

export type PayoutStatus =
  | "ready_to_send"
  | "sent_to_fx_partner"
  | "processing"
  | "paid"
  | "failed"
  | "cancelled"
  | "reconciled";

// Allowed transitions per the locked state machine.
const ALLOWED: Record<PayoutStatus, PayoutStatus[]> = {
  ready_to_send: ["sent_to_fx_partner", "cancelled"],
  sent_to_fx_partner: ["processing", "failed", "cancelled"],
  processing: ["paid", "failed"],
  paid: ["reconciled"],
  failed: ["ready_to_send", "cancelled"],
  cancelled: [],
  reconciled: [],
};

// Seed payouts for every payable created in the current closing. Idempotent —
// skips if a payout already exists for the payable.
export const seedPayoutsForClosing = async (
  tx: Tx,
  productId: string,
  businessDate: string,
): Promise<void> => {
  const payables = await tx
    .select()
    .from(redemptionPayables)
    .where(
      and(
        eq(redemptionPayables.productId, productId),
        eq(redemptionPayables.createdAtBusinessDate, businessDate),
      ),
    );
  if (payables.length === 0) return;

  const existing = await tx
    .select({ id: fxPartnerPayouts.redemptionPayableId })
    .from(fxPartnerPayouts)
    .where(
      inArray(
        fxPartnerPayouts.redemptionPayableId,
        payables.map((p) => p.id),
      ),
    );
  const have = new Set(existing.map((e) => e.id));
  const expectedPayment = await nextBusinessDay(businessDate, tx);

  for (const p of payables) {
    if (have.has(p.id)) continue;
    await tx.insert(fxPartnerPayouts).values({
      productId,
      redemptionPayableId: p.id,
      fxPartnerUserId: p.fxPartnerUserId,
      brlAmount: p.brlAmount,
      expectedPaymentBusinessDate: expectedPayment,
      status: "ready_to_send",
      statusHistory: [
        {
          from: null,
          to: "ready_to_send",
          at: new Date().toISOString(),
          actor: "system",
          role: "system",
          note: "seeded at cotization closing",
        },
      ],
    });
  }
};

export type TransitionInput = {
  payoutId: string;
  toStatus: PayoutStatus;
  clientSubmissionId: string;
  operatorRole: string;
  operatorActor: string;
  // Per-status payloads:
  externalRef?: string;
  paidAmountBrl?: string;
  cashAccountId?: string;
  bankRef?: string;
  acknowledgedCashShortfall?: boolean;
  forceAmountOverride?: boolean;
  reconciliationReference?: string;
  forceReconcile?: boolean;
  justification?: string;
  failedReason?: string;
  cancelledReason?: string;
  expectedPaymentBusinessDate?: string;
  note?: string;
};

export type TransitionResult = {
  payout: typeof fxPartnerPayouts.$inferSelect;
  payable: typeof redemptionPayables.$inferSelect;
  duplicate: boolean;
  warning?: string;
};

const appendHistory = (
  current: unknown,
  entry: object,
): object[] => {
  const arr = Array.isArray(current) ? (current as object[]) : [];
  return [...arr, entry];
};

export const transitionPayout = async (
  input: TransitionInput,
): Promise<TransitionResult> => {
  if (input.operatorRole !== "admin") {
    throw new PayoutTransitionError(
      "forbidden_role",
      "only admin operators can transition payouts",
      403,
    );
  }
  if (!input.clientSubmissionId) {
    throw new PayoutTransitionError(
      "missing_idempotency_key",
      "clientSubmissionId is required",
    );
  }

  return await db.transaction(async (tx) => {
    const [pre] = await tx
      .select()
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.id, input.payoutId))
      .limit(1);
    if (!pre) {
      throw new PayoutTransitionError("payout_not_found", "not found", 404);
    }
    await lockProduct(tx, pre.productId);
    await lockProductDate(tx, pre.productId, pre.expectedPaymentBusinessDate);

    // Idempotency short-circuit.
    const [prior] = await tx
      .select()
      .from(payoutTransitionIdempotency)
      .where(
        and(
          eq(payoutTransitionIdempotency.payoutId, input.payoutId),
          eq(
            payoutTransitionIdempotency.clientSubmissionId,
            input.clientSubmissionId,
          ),
        ),
      )
      .limit(1);
    if (prior) {
      const stored = prior.resultJson as TransitionResult;
      return { ...stored, duplicate: true };
    }

    // State machine guard.
    const from = pre.status as PayoutStatus;
    const allowed = ALLOWED[from];
    if (!allowed.includes(input.toStatus)) {
      throw new PayoutTransitionError(
        "invalid_transition",
        `cannot transition from ${from} to ${input.toStatus}`,
      );
    }

    const [payable0] = await tx
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.id, pre.redemptionPayableId))
      .limit(1);
    if (!payable0) {
      throw new PayoutTransitionError("payable_not_found", "missing payable", 500);
    }

    let warning: string | undefined;
    const updatePayout: Partial<typeof fxPartnerPayouts.$inferInsert> = {
      updatedAt: new Date(),
    };
    let payableNewStatus: typeof payable0.status | null = null;

    // Per-status handling.
    if (input.toStatus === "sent_to_fx_partner") {
      if (!input.externalRef || !input.externalRef.trim()) {
        throw new PayoutTransitionError(
          "missing_external_ref",
          "externalRef is required to mark sent",
        );
      }
      updatePayout.externalRef = input.externalRef.trim();
      payableNewStatus = "payment_in_progress";

      if (input.expectedPaymentBusinessDate) {
        const d = input.expectedPaymentBusinessDate;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
          throw new PayoutTransitionError("invalid_date", "invalid date");
        }
        if (d < pre.expectedPaymentBusinessDate) {
          throw new PayoutTransitionError(
            "payment_date_backwards",
            "new expected payment date must be on or after the original",
          );
        }
        const [cal] = await tx
          .select()
          .from(businessCalendar)
          .where(eq(businessCalendar.date, d))
          .limit(1);
        if (!cal || !cal.isBusinessDay) {
          throw new PayoutTransitionError(
            "not_business_day",
            "new expected payment date is not a business day",
          );
        }
        updatePayout.expectedPaymentBusinessDate = d;
      }
    } else if (input.toStatus === "processing") {
      // No required fields beyond audit.
    } else if (input.toStatus === "paid") {
      const paidStr = input.paidAmountBrl ?? pre.brlAmount;
      const paidCents = toCents(paidStr);
      if (paidCents <= 0n) {
        throw new PayoutTransitionError("invalid_amount", "amount must be positive");
      }
      const expectedCents = toCents(pre.brlAmount);
      if (paidCents !== expectedCents) {
        if (!input.forceAmountOverride || !input.justification?.trim()) {
          throw new PayoutTransitionError(
            "amount_mismatch",
            `paid amount ${fromCents(paidCents)} differs from payable amount ${fromCents(expectedCents)}`,
          );
        }
        warning = `amount discrepancy: paid ${fromCents(paidCents)} vs payable ${fromCents(expectedCents)}`;
      }
      if (!input.cashAccountId) {
        throw new PayoutTransitionError(
          "missing_cash_account",
          "cashAccountId is required to mark paid",
        );
      }
      const today = todayInBrasilia();
      if (pre.expectedPaymentBusinessDate > today) {
        throw new PayoutTransitionError(
          "future_dated_payment",
          `expected payment date ${pre.expectedPaymentBusinessDate} is in the future (today ${today})`,
        );
      }
      const [acct] = await tx
        .select()
        .from(cashAccounts)
        .where(
          and(
            eq(cashAccounts.id, input.cashAccountId),
            eq(cashAccounts.productId, pre.productId),
          ),
        )
        .limit(1);
      if (!acct) {
        throw new PayoutTransitionError(
          "cash_account_not_found",
          "selected cash account not found for this product",
        );
      }
      const balCents = toCents(acct.currentBalance);
      if (paidCents > balCents && input.acknowledgedCashShortfall !== true) {
        throw new PayoutTransitionError(
          "cash_shortfall_unconfirmed",
          "amount exceeds account balance; explicit acknowledgment required",
        );
      }
      // Insert cash_movement debit with structured bankRef.
      const [mv] = await tx
        .insert(cashMovements)
        .values({
          productId: pre.productId,
          accountId: acct.id,
          amount: `-${fromCents(paidCents)}`,
          reason: "Pagamento de resgate",
          relatedEntityType: "redemption_payout",
          relatedEntityId: pre.id,
          businessDate: today,
          bankRef: input.bankRef?.trim() || null,
          createdBy: input.operatorActor,
        })
        .returning();
      if (!mv) throw new Error("failed to insert cash_movement");
      await tx
        .update(cashAccounts)
        .set({ currentBalance: fromCents(balCents - paidCents) })
        .where(eq(cashAccounts.id, acct.id));

      updatePayout.cashAccountId = acct.id;
      updatePayout.cashMovementId = mv.id;
      updatePayout.actualPaidAt = new Date();
      updatePayout.actualPaidBusinessDate = today;
      // Only flip payable to "paid" when amount matches exactly. On override,
      // keep payable in payment_in_progress so a reconciler resolves it.
      payableNewStatus = warning ? "payment_in_progress" : "paid";
    } else if (input.toStatus === "reconciled") {
      // Require references match unless force.
      const mv = pre.cashMovementId
        ? await tx
            .select()
            .from(cashMovements)
            .where(eq(cashMovements.id, pre.cashMovementId))
            .limit(1)
            .then((r) => r[0])
        : null;
      const bankRef = mv?.bankRef ?? null;
      const recRef = (input.reconciliationReference ?? "").trim();
      if (!recRef) {
        throw new PayoutTransitionError(
          "missing_reconciliation_reference",
          "reconciliationReference is required",
        );
      }
      const matches = bankRef && bankRef === recRef;
      if (!matches) {
        if (!input.forceReconcile || !input.justification?.trim()) {
          throw new PayoutTransitionError(
            "reconciliation_mismatch",
            `bankRef ${bankRef ?? "(none)"} does not match reconciliationReference ${recRef}`,
          );
        }
        warning = `forced reconciliation with mismatched references (bank=${bankRef ?? "none"}, supplied=${recRef})`;
      }
      updatePayout.reconciledAt = new Date();
      payableNewStatus = "reconciled";
    } else if (input.toStatus === "failed") {
      if (!input.failedReason?.trim()) {
        throw new PayoutTransitionError(
          "missing_reason",
          "failedReason is required",
        );
      }
      updatePayout.failedReason = input.failedReason.trim();
      // Payable status untouched; it surfaces as "requires follow-up".
    } else if (input.toStatus === "cancelled") {
      if (!input.cancelledReason?.trim()) {
        throw new PayoutTransitionError(
          "missing_reason",
          "cancelledReason is required",
        );
      }
      updatePayout.cancelledReason = input.cancelledReason.trim();
      // Operational cancel: payable stays open (or in payment_in_progress);
      // never restore units, never recompute NAV, never touch cota.
    }

    updatePayout.status = input.toStatus;
    updatePayout.statusHistory = appendHistory(pre.statusHistory, {
      from,
      to: input.toStatus,
      at: new Date().toISOString(),
      actor: input.operatorActor,
      role: input.operatorRole,
      note: input.note ?? input.justification ?? null,
      clientSubmissionId: input.clientSubmissionId,
    });

    const [updatedPayout] = await tx
      .update(fxPartnerPayouts)
      .set(updatePayout)
      .where(eq(fxPartnerPayouts.id, pre.id))
      .returning();

    let updatedPayable = payable0;
    if (payableNewStatus && payableNewStatus !== payable0.status) {
      const [pUpd] = await tx
        .update(redemptionPayables)
        .set({ status: payableNewStatus })
        .where(eq(redemptionPayables.id, payable0.id))
        .returning();
      updatedPayable = pUpd!;
    }

    await tx.insert(auditEvents).values({
      actor: input.operatorActor,
      entityType: "redemption_payout",
      entityId: pre.id,
      action: `redemption_payout.${from}_to_${input.toStatus}`,
      before: pre,
      after: updatedPayout,
      reason: input.justification ?? input.note ?? input.failedReason ?? input.cancelledReason ?? null,
    });

    const result: TransitionResult = {
      payout: updatedPayout!,
      payable: updatedPayable,
      duplicate: false,
      ...(warning ? { warning } : {}),
    };
    await tx.insert(payoutTransitionIdempotency).values({
      payoutId: pre.id,
      clientSubmissionId: input.clientSubmissionId,
      toStatus: input.toStatus,
      resultJson: result as unknown as object,
    });

    return result;
  });
};

export const adjustPayableAmount = async (input: {
  payableId: string;
  newAmountBrl: string;
  reason: string;
  operatorActor: string;
}) => {
  const [existing] = await db
    .select()
    .from(redemptionPayables)
    .where(eq(redemptionPayables.id, input.payableId))
    .limit(1);
  if (!existing) {
    throw new PayableAmountAdjustmentError(
      "payable_not_found",
      "Passivo de resgate não encontrado.",
      404,
    );
  }

  const configuredProductId = getConfiguredProductId();
  if (existing.productId !== configuredProductId) {
    throw new PayableAmountAdjustmentError(
      "product_mismatch",
      "Passivo pertence a outro produto. Ajuste não permitido.",
      409,
    );
  }

  return db.transaction(async (tx) => {
    await lockProduct(tx, existing.productId);

    const [payable] = await tx
      .select()
      .from(redemptionPayables)
      .where(eq(redemptionPayables.id, input.payableId))
      .limit(1);
    if (!payable) {
      throw new PayableAmountAdjustmentError(
        "payable_not_found",
        "Passivo de resgate não encontrado.",
        404,
      );
    }
    if (payable.productId !== configuredProductId) {
      throw new PayableAmountAdjustmentError(
        "product_mismatch",
        "Passivo pertence a outro produto. Ajuste não permitido.",
        409,
      );
    }
    if (payable.status !== "open") {
      throw new PayableAmountAdjustmentError(
        "payable_not_open",
        "Passivo de resgate não está em aberto. Ajuste não permitido.",
        409,
      );
    }

    const [payout] = await tx
      .select()
      .from(fxPartnerPayouts)
      .where(eq(fxPartnerPayouts.redemptionPayableId, payable.id))
      .limit(1);
    if (!payout || payout.status !== "ready_to_send") {
      throw new PayableAmountAdjustmentError(
        "payout_not_ready",
        "Pagamento vinculado não está pronto para envio. Ajuste não permitido.",
        409,
      );
    }

    const [claimAudit] = await tx
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, "redemption_payout"),
          eq(auditEvents.entityId, payout.id),
          inArray(auditEvents.action, [
            "claim_pix_fetched",
            "redemption_payout.claim_pix_fetched",
          ]),
        ),
      )
      .limit(1);
    if (claimAudit) {
      throw new PayableAmountAdjustmentError(
        "claim_pix_already_fetched",
        "Já foi gerado PIX para este pagamento. Ajuste bloqueado para evitar cobrança duplicada.",
        409,
      );
    }

    const currentAmount = D(payable.brlAmount);
    const newAmount = D(input.newAmountBrl);
    if (!newAmount.lt(currentAmount)) {
      throw new PayableAmountAdjustmentError(
        "amount_not_reduced",
        "O novo valor deve ser menor que o valor atual. Aumento não permitido.",
        400,
      );
    }
    const normalizedAmount = newAmount.toFixed(2);

    const [updatedPayable] = await tx
      .update(redemptionPayables)
      .set({ brlAmount: normalizedAmount })
      .where(eq(redemptionPayables.id, payable.id))
      .returning();
    const [updatedPayout] = await tx
      .update(fxPartnerPayouts)
      .set({ brlAmount: normalizedAmount, updatedAt: new Date() })
      .where(eq(fxPartnerPayouts.id, payout.id))
      .returning();

    if (_failPayableAdjustmentAfterUpdatesForTests) {
      throw new Error("forced payable adjustment failure after amount updates");
    }

    await tx.insert(auditEvents).values({
      actor: input.operatorActor,
      entityType: "redemption_payable",
      entityId: payable.id,
      action: "payable_amount_adjusted",
      before: { payable, payout },
      after: { payable: updatedPayable, payout: updatedPayout },
      reason: input.reason,
    });

    return { payable: updatedPayable!, payout: updatedPayout! };
  });
};

// Listings.
export const listPayables = async (
  productId: string,
  statusFilter?: string,
): Promise<
  Array<typeof redemptionPayables.$inferSelect & { payoutStatus: string | null; payoutId: string | null }>
> => {
  const rows = await db
    .select({
      p: redemptionPayables,
      payoutStatus: fxPartnerPayouts.status,
      payoutId: fxPartnerPayouts.id,
    })
    .from(redemptionPayables)
    .leftJoin(
      fxPartnerPayouts,
      eq(fxPartnerPayouts.redemptionPayableId, redemptionPayables.id),
    )
    .where(
      and(
        eq(redemptionPayables.productId, productId),
        statusFilter
          ? eq(redemptionPayables.status, statusFilter as "open")
          : sql`true`,
      ),
    )
    .orderBy(desc(redemptionPayables.createdAt));
  return rows.map((r) => ({
    ...r.p,
    payoutStatus: r.payoutStatus,
    payoutId: r.payoutId,
  }));
};

export const listPayouts = async (
  productId: string,
  statusFilter?: string,
): Promise<Array<typeof fxPartnerPayouts.$inferSelect>> => {
  const rows = await db
    .select()
    .from(fxPartnerPayouts)
    .where(
      and(
        eq(fxPartnerPayouts.productId, productId),
        statusFilter
          ? eq(fxPartnerPayouts.status, statusFilter as "ready_to_send")
          : sql`true`,
      ),
    )
    .orderBy(desc(fxPartnerPayouts.createdAt));
  return rows;
};

export const getPayoutDetail = async (
  id: string,
): Promise<{
  payout: typeof fxPartnerPayouts.$inferSelect;
  payable: typeof redemptionPayables.$inferSelect;
  cashMovement: typeof cashMovements.$inferSelect | null;
} | null> => {
  const [payout] = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.id, id))
    .limit(1);
  if (!payout) return null;
  const [payable] = await db
    .select()
    .from(redemptionPayables)
    .where(eq(redemptionPayables.id, payout.redemptionPayableId))
    .limit(1);
  let cashMovement: typeof cashMovements.$inferSelect | null = null;
  if (payout.cashMovementId) {
    const [mv] = await db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.id, payout.cashMovementId))
      .limit(1);
    cashMovement = mv ?? null;
  }
  return { payout, payable: payable!, cashMovement };
};

// Liquidity banner aggregation.
export const getLiquidityBanner = async (
  productId: string,
): Promise<{
  openObligations: string;
  operationalCash: string;
  pendingInvestmentBridgeAvailable: string;
  etfSaleNeedAfterBridge: string;
  shortfall: string;
}> => {
  const obligationsAgg = await db
    .select({
      s: sql<string>`COALESCE(SUM(${fxPartnerPayouts.brlAmount}), 0)::text`,
    })
    .from(fxPartnerPayouts)
    .where(
      and(
        eq(fxPartnerPayouts.productId, productId),
        inArray(fxPartnerPayouts.status, [
          "ready_to_send",
          "sent_to_fx_partner",
          "processing",
        ]),
      ),
    );
  const obligations = toCents(obligationsAgg[0]?.s ?? "0");

  const { getCashDecomposition } = await import("./cash-decomposition");
  const cash = await getCashDecomposition(productId);
  const opCash = toCents(cash.freeOperationalCash);
  const bridgeAvail = toCents(cash.aportePendenteDisponivel);

  const etfNeed =
    obligations - opCash - bridgeAvail > 0n
      ? obligations - opCash - bridgeAvail
      : 0n;
  const shortfall = etfNeed; // For MVP banner, ETF need is the shortfall.

  return {
    openObligations: fromCents(obligations),
    operationalCash: fromCents(opCash),
    pendingInvestmentBridgeAvailable: fromCents(bridgeAvail),
    etfSaleNeedAfterBridge: fromCents(etfNeed),
    shortfall: fromCents(shortfall),
  };
};
