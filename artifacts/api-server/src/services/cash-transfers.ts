import {
  db,
  cashAccounts,
  cashMovements,
  dailyClosings,
} from "@workspace/db";
import { D } from "@workspace/calc";
import { eq, and, gte } from "drizzle-orm";
import { randomUUID } from "crypto";
import { lockProduct, lockProductDate } from "./locks";

export class CashTransferValidationError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export type CashTransferInputDto = {
  productId: string;
  fromAccountId: string;
  toAccountId: string;
  amount: string;
  businessDate: string;
  description?: string | null;
};

export const registerCashTransfer = async (input: CashTransferInputDto) => {
  const amtNum = Number(input.amount);
  if (!Number.isFinite(amtNum) || amtNum <= 0) {
    throw new CashTransferValidationError("invalid_amount", "amount deve ser maior que zero");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate)) {
    throw new CashTransferValidationError("invalid_date", "businessDate deve estar no formato YYYY-MM-DD");
  }
  if (input.fromAccountId === input.toAccountId) {
    throw new CashTransferValidationError(
      "same_account",
      "Conta de origem e destino devem ser diferentes",
    );
  }

  return db.transaction(async (tx) => {
    // cash_accounts is shared across business dates, so serialize all balance
    // writers for the product before taking the date-specific lock.
    await lockProduct(tx, input.productId);
    await lockProductDate(tx, input.productId, input.businessDate);

    // Guard: block transfers on or before an already-closed date (same as trade guard).
    const conflictingClosing = await tx
      .select({ businessDate: dailyClosings.businessDate })
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.productId, input.productId),
          eq(dailyClosings.status, "closed"),
          gte(dailyClosings.businessDate, input.businessDate),
        ),
      )
      .limit(1);
    if (conflictingClosing[0]) {
      throw new CashTransferValidationError(
        "date_already_closed",
        `O dia ${input.businessDate} já foi fechado. Transferências nessa data não são permitidas.`,
      );
    }

    const [fromAcct, toAcct] = await Promise.all([
      tx
        .select()
        .from(cashAccounts)
        .where(eq(cashAccounts.id, input.fromAccountId))
        .limit(1)
        .then((r) => r[0]),
      tx
        .select()
        .from(cashAccounts)
        .where(eq(cashAccounts.id, input.toAccountId))
        .limit(1)
        .then((r) => r[0]),
    ]);

    if (!fromAcct) {
      throw new CashTransferValidationError("account_not_found", `Conta ${input.fromAccountId} não encontrada`);
    }
    if (!toAcct) {
      throw new CashTransferValidationError("account_not_found", `Conta ${input.toAccountId} não encontrada`);
    }
    if (fromAcct.productId !== input.productId) {
      throw new CashTransferValidationError("wrong_product", "Conta de origem pertence a outro produto");
    }
    if (toAcct.productId !== input.productId) {
      throw new CashTransferValidationError("wrong_product", "Conta de destino pertence a outro produto");
    }

    const fromBalance = D(fromAcct.currentBalance);
    const amt = D(input.amount);

    if (fromBalance.lt(amt)) {
      throw new CashTransferValidationError(
        "insufficient_balance",
        `Saldo insuficiente na conta de origem: disponível R$ ${fromBalance.toFixed(2)}, solicitado R$ ${amt.toFixed(2)}`,
      );
    }

    const transferId = randomUUID();
    const reason = input.description?.trim() || "internal_transfer";

    // Debit source
    await tx.insert(cashMovements).values({
      productId: input.productId,
      accountId: input.fromAccountId,
      amount: amt.negated().toFixed(2),
      reason,
      relatedEntityType: "cash_transfer",
      relatedEntityId: transferId,
      businessDate: input.businessDate,
      createdBy: "system",
    });
    await tx
      .update(cashAccounts)
      .set({ currentBalance: fromBalance.minus(amt).toFixed(2) })
      .where(eq(cashAccounts.id, input.fromAccountId));

    // Credit destination
    const toBalance = D(toAcct.currentBalance);
    await tx.insert(cashMovements).values({
      productId: input.productId,
      accountId: input.toAccountId,
      amount: amt.toFixed(2),
      reason,
      relatedEntityType: "cash_transfer",
      relatedEntityId: transferId,
      businessDate: input.businessDate,
      createdBy: "system",
    });
    await tx
      .update(cashAccounts)
      .set({ currentBalance: toBalance.plus(amt).toFixed(2) })
      .where(eq(cashAccounts.id, input.toAccountId));

    return {
      transferId,
      fromAccountId: input.fromAccountId,
      toAccountId: input.toAccountId,
      amount: amt.toFixed(2),
      fromBalance: fromBalance.minus(amt).toFixed(2),
      toBalance: toBalance.plus(amt).toFixed(2),
    };
  });
};
