// BREY fee revenue (Receita BREY / Taxa BREY) service.
//
// Source of truth (canonical):
//   unpaid_fee_balance(productId) =
//     sum(fee_provisions.provision_amount) − sum(fee_payments.amount)
//
// A retirada da Taxa BREY:
//   - reduces the unpaid fee balance,
//   - debits a cash account (cash_movements row),
//   - emits an audit_events row.
// It MUST NOT touch nav_snapshots, cota_history, daily_closings or
// unit_ledger — the cota was already impacted at the daily provisioning.

import {
  db,
  cashAccounts,
  cashMovements,
  feeProvisions,
  feePayments,
  navSnapshots,
  auditEvents,
  businessCalendar,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { lockProduct, lockProductDate } from "./locks";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Plain-error class with a stable code so the route layer can map it to a
// 400/403 + friendly Portuguese message without sniffing strings.
export class FeeRevenueError extends Error {
  constructor(public code: string, message: string, public httpStatus = 400) {
    super(message);
    this.name = "FeeRevenueError";
  }
}

const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

// "Today in Brasília" as yyyy-mm-dd. UTC-3 with no DST.
export const todayInBrasilia = (now: Date = new Date()): string => {
  const shifted = new Date(now.getTime() + BRT_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
};

const sumNumeric = async (
  exec: Tx | typeof db,
  table: typeof feeProvisions | typeof feePayments,
  col: typeof feeProvisions.provisionAmount | typeof feePayments.amount,
  productId: string,
): Promise<string> => {
  const r = await exec
    .select({ s: sql<string>`COALESCE(SUM(${col}), 0)::text` })
    .from(table)
    .where(eq(table.productId, productId));
  return r[0]?.s ?? "0";
};

const toCents = (s: string): bigint => {
  // String → integer cents (avoid float). Accepts "123", "123.4", "123.45".
  const m = /^(-?)(\d+)(?:\.(\d{0,2}))?\d*$/.exec(s.trim());
  if (!m) throw new FeeRevenueError("invalid_amount", `invalid numeric: ${s}`);
  const sign = m[1] === "-" ? -1n : 1n;
  const whole = BigInt(m[2]);
  const frac = (m[3] ?? "").padEnd(2, "0");
  return sign * (whole * 100n + BigInt(frac));
};

const fromCents = (c: bigint): string => {
  const neg = c < 0n;
  const abs = neg ? -c : c;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
};

export type FeeSummary = {
  productId: string;
  totalProvisioned: string;
  totalPaid: string;
  unpaidBalance: string;
  acumuladoMes: string;
  lastProvision: {
    businessDate: string;
    baseNav: string;
    dailyRate: string;
    provisionAmount: string;
  } | null;
};

export const getFeeSummary = async (productId: string): Promise<FeeSummary> => {
  const totalProvisioned = await sumNumeric(
    db,
    feeProvisions,
    feeProvisions.provisionAmount,
    productId,
  );
  const totalPaid = await sumNumeric(db, feePayments, feePayments.amount, productId);
  const unpaid = fromCents(toCents(totalProvisioned) - toCents(totalPaid));

  // Acumulado no mês (Brasília): provisões cujo business_date está no mês corrente.
  const today = todayInBrasilia();
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthAgg = await db
    .select({ s: sql<string>`COALESCE(SUM(${feeProvisions.provisionAmount}), 0)::text` })
    .from(feeProvisions)
    .where(
      and(
        eq(feeProvisions.productId, productId),
        sql`${feeProvisions.businessDate} >= ${monthStart}`,
      ),
    );
  const acumuladoMes = monthAgg[0]?.s ?? "0";

  const last = await db
    .select()
    .from(feeProvisions)
    .where(eq(feeProvisions.productId, productId))
    .orderBy(sql`${feeProvisions.businessDate} DESC`)
    .limit(1);

  return {
    productId,
    totalProvisioned,
    totalPaid,
    unpaidBalance: unpaid,
    acumuladoMes,
    lastProvision: last[0]
      ? {
          businessDate: last[0].businessDate,
          baseNav: last[0].baseNav,
          dailyRate: last[0].dailyRate,
          provisionAmount: last[0].provisionAmount,
        }
      : null,
  };
};

export const listFeeProvisions = async (productId: string) => {
  const rows = await db
    .select()
    .from(feeProvisions)
    .where(eq(feeProvisions.productId, productId))
    .orderBy(sql`${feeProvisions.businessDate} DESC`);
  return rows;
};

// ────────────────────────────────────────────────────────────────────────────
// Fee history — per-day rows used by the "Histórico de provisões diárias" table.
//
// All running sums are computed server-side in BigInt (cents) so the frontend
// never needs to perform arithmetic on monetary values.
//
// feePayableAsOfDate(D) =
//   SUM(feeProvisions where businessDate <= D)
//   − SUM(feePayments where businessDate <= D)
//
// navBeforeBreyFee(D) = economicNav(D) + feePayableAsOfDate(D)
//   where economicNav is navSnapshots.postBatchEconomicNav for that closing.
// ────────────────────────────────────────────────────────────────────────────
export type FeeHistoryRow = {
  businessDate: string;
  economicNav: string;
  provisionedToday: string;
  feePayableAsOfDate: string;
  navBeforeBreyFee: string;
  closingId?: string;
};

export const listFeeHistory = async (productId: string): Promise<FeeHistoryRow[]> => {
  // Fetch all provisions (ascending — we need sequential window summation).
  const provs = await db
    .select({
      businessDate: feeProvisions.businessDate,
      provisionAmount: feeProvisions.provisionAmount,
      snapshotId: feeProvisions.snapshotId,
      economicNav: navSnapshots.postBatchEconomicNav,
    })
    .from(feeProvisions)
    .leftJoin(navSnapshots, eq(navSnapshots.id, feeProvisions.snapshotId))
    .where(eq(feeProvisions.productId, productId))
    .orderBy(sql`${feeProvisions.businessDate} ASC`);

  if (provs.length === 0) return [];

  // Fetch all payments for this product (ascending by businessDate for pointer).
  const pays = await db
    .select({
      businessDate: feePayments.businessDate,
      amount: feePayments.amount,
    })
    .from(feePayments)
    .where(eq(feePayments.productId, productId))
    .orderBy(sql`${feePayments.businessDate} ASC`);

  // Two-pointer window accumulation using BigInt (no float arithmetic).
  let cumulativeProv = 0n;
  let cumulativePay = 0n;
  let payIdx = 0;

  const rows: FeeHistoryRow[] = provs.map((prov) => {
    cumulativeProv += toCents(prov.provisionAmount);

    // Advance payment pointer: include all payments with businessDate <= prov.businessDate.
    while (payIdx < pays.length && pays[payIdx].businessDate <= prov.businessDate) {
      cumulativePay += toCents(pays[payIdx].amount);
      payIdx++;
    }

    const feePayableCents = cumulativeProv - cumulativePay;
    const economicNav = prov.economicNav ?? "0";
    const navBeforeBreyFeeCents = toCents(economicNav) + feePayableCents;

    return {
      businessDate: prov.businessDate,
      economicNav,
      provisionedToday: prov.provisionAmount,
      feePayableAsOfDate: fromCents(feePayableCents),
      navBeforeBreyFee: fromCents(navBeforeBreyFeeCents),
      closingId: prov.snapshotId ?? undefined,
    };
  });

  // Newest first for the UI.
  return rows.reverse();
};

export const listFeePayments = async (productId: string) => {
  const rows = await db
    .select({
      p: feePayments,
      accountName: cashAccounts.name,
    })
    .from(feePayments)
    .leftJoin(cashAccounts, eq(cashAccounts.id, feePayments.cashAccountId))
    .where(eq(feePayments.productId, productId))
    .orderBy(sql`${feePayments.paidAt} DESC`);
  return rows.map(({ p, accountName }) => ({
    id: p.id,
    productId: p.productId,
    businessDate: p.businessDate,
    paidAt: p.paidAt,
    amount: p.amount,
    cashAccountId: p.cashAccountId,
    cashAccountName: accountName,
    note: p.note,
    clientSubmissionId: p.clientSubmissionId,
    createdBy: p.createdBy,
  }));
};

export type RecordFeePaymentInput = {
  productId: string;
  amount: string; // decimal string
  cashAccountId: string;
  clientSubmissionId: string;
  businessDate?: string; // defaults to today-in-Brasilia
  note?: string | null;
  acknowledgedCashShortfall?: boolean;
  operatorRole: string;
  operatorActor: string;
};

export type RecordFeePaymentResult = {
  payment: {
    id: string;
    productId: string;
    businessDate: string;
    amount: string;
    cashAccountId: string;
    note: string | null;
    clientSubmissionId: string;
    paidAt: Date;
    createdBy: string | null;
  };
  duplicate: boolean;
  unpaidBalanceAfter: string;
};

export const recordFeePayment = async (
  input: RecordFeePaymentInput,
): Promise<RecordFeePaymentResult> => {
  if (input.operatorRole !== "admin") {
    throw new FeeRevenueError(
      "forbidden_role",
      "only admin operators can register a fee payment",
      403,
    );
  }

  // Amount validation.
  let amountCents: bigint;
  try {
    amountCents = toCents(input.amount);
  } catch {
    throw new FeeRevenueError("invalid_amount", "invalid amount");
  }
  if (amountCents <= 0n) {
    throw new FeeRevenueError("invalid_amount", "amount must be positive");
  }
  const amount = fromCents(amountCents);

  const businessDate = input.businessDate ?? todayInBrasilia();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    throw new FeeRevenueError("invalid_date", "invalid business_date");
  }

  return await db.transaction(async (tx) => {
    // 1a) Product-global lock — same key used by runAndPersistClosing. This
    //     guarantees a fee payment and a closing on ANY business date for the
    //     same product cannot interleave their reads/writes of shared
    //     fee/cash state. Must be acquired BEFORE the (product, date) lock.
    await lockProduct(tx, input.productId);
    // 1b) Serialize fee payments with same-day closing on the chosen date.
    await lockProductDate(tx, input.productId, businessDate);

    // 2. Idempotency short-circuit by (productId, clientSubmissionId).
    const existing = await tx
      .select()
      .from(feePayments)
      .where(
        and(
          eq(feePayments.productId, input.productId),
          eq(feePayments.clientSubmissionId, input.clientSubmissionId),
        ),
      )
      .limit(1);
    if (existing[0]) {
      const totalProv = await sumNumeric(
        tx,
        feeProvisions,
        feeProvisions.provisionAmount,
        input.productId,
      );
      const totalPaid = await sumNumeric(
        tx,
        feePayments,
        feePayments.amount,
        input.productId,
      );
      return {
        payment: {
          id: existing[0].id,
          productId: existing[0].productId,
          businessDate: existing[0].businessDate,
          amount: existing[0].amount,
          cashAccountId: existing[0].cashAccountId ?? "",
          note: existing[0].note,
          clientSubmissionId: existing[0].clientSubmissionId,
          paidAt: existing[0].paidAt,
          createdBy: existing[0].createdBy,
        },
        duplicate: true,
        unpaidBalanceAfter: fromCents(toCents(totalProv) - toCents(totalPaid)),
      };
    }

    // 3. Validate business_date is a business day for this product.
    const [calRow] = await tx
      .select()
      .from(businessCalendar)
      .where(eq(businessCalendar.date, businessDate))
      .limit(1);
    if (!calRow || !calRow.isBusinessDay) {
      throw new FeeRevenueError(
        "missing_business_day",
        `business_date ${businessDate} is not a business day`,
      );
    }

    // 4. Compute server-authoritative unpaid balance and reject if amount > unpaid.
    const totalProv = await sumNumeric(
      tx,
      feeProvisions,
      feeProvisions.provisionAmount,
      input.productId,
    );
    const totalPaid = await sumNumeric(
      tx,
      feePayments,
      feePayments.amount,
      input.productId,
    );
    const unpaidCents = toCents(totalProv) - toCents(totalPaid);
    if (amountCents > unpaidCents) {
      throw new FeeRevenueError(
        "fee_amount_exceeds_payable",
        `amount ${amount} exceeds unpaid balance ${fromCents(unpaidCents)}`,
      );
    }

    // 5. Server-side cash balance re-read inside the tx (never trust client).
    const [acct] = await tx
      .select()
      .from(cashAccounts)
      .where(
        and(
          eq(cashAccounts.id, input.cashAccountId),
          eq(cashAccounts.productId, input.productId),
        ),
      )
      .limit(1);
    if (!acct) {
      throw new FeeRevenueError(
        "cash_account_not_found",
        "selected cash account not found for this product",
      );
    }
    const balanceCents = toCents(acct.currentBalance);
    if (amountCents > balanceCents && input.acknowledgedCashShortfall !== true) {
      throw new FeeRevenueError(
        "cash_shortfall_unconfirmed",
        "amount exceeds selected account balance; require explicit acknowledgment",
      );
    }

    // 6. Debit cash: insert cash_movements row + update cashAccounts snapshot.
    const [mv] = await tx
      .insert(cashMovements)
      .values({
        productId: input.productId,
        accountId: acct.id,
        amount: `-${amount}`, // signed: debit
        reason: "Retirada Taxa BREY",
        relatedEntityType: "fee_payment",
        // relatedEntityId set after we know payment id (re-update below).
        relatedEntityId: null,
        businessDate,
        createdBy: input.operatorActor,
      })
      .returning();
    if (!mv) throw new Error("failed to insert cash_movement");

    const newBalance = fromCents(balanceCents - amountCents);
    await tx
      .update(cashAccounts)
      .set({ currentBalance: newBalance })
      .where(eq(cashAccounts.id, acct.id));

    // 7. Insert fee_payments row.
    const [pay] = await tx
      .insert(feePayments)
      .values({
        productId: input.productId,
        businessDate,
        amount,
        cashAccountId: acct.id,
        cashMovementId: mv.id,
        note: input.note ?? null,
        clientSubmissionId: input.clientSubmissionId,
        createdBy: input.operatorActor,
      })
      .returning();
    if (!pay) throw new Error("failed to insert fee_payment");

    await tx
      .update(cashMovements)
      .set({ relatedEntityId: pay.id })
      .where(eq(cashMovements.id, mv.id));

    // 8. Audit log row.
    await tx.insert(auditEvents).values({
      actor: input.operatorActor,
      entityType: "fee_payment",
      entityId: pay.id,
      action: "fee_payment.recorded",
      before: null,
      after: {
        productId: input.productId,
        businessDate,
        amount,
        cashAccountId: acct.id,
        cashAccountName: acct.name,
        clientSubmissionId: input.clientSubmissionId,
        note: input.note ?? null,
        acknowledgedCashShortfall:
          input.acknowledgedCashShortfall === true ? true : false,
      },
      reason: input.note ?? null,
    });

    return {
      payment: {
        id: pay.id,
        productId: pay.productId,
        businessDate: pay.businessDate,
        amount: pay.amount,
        cashAccountId: pay.cashAccountId ?? acct.id,
        note: pay.note,
        clientSubmissionId: pay.clientSubmissionId,
        paidAt: pay.paidAt,
        createdBy: pay.createdBy,
      },
      duplicate: false,
      unpaidBalanceAfter: fromCents(unpaidCents - amountCents),
    };
  });
};
