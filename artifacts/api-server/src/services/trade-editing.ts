import {
  db,
  trades,
  assetMovements,
  assetPositions,
  cashAccounts,
  cashMovements,
  dailyClosings,
  auditEvents,
} from "@workspace/db";
import { and, eq, gt, gte } from "drizzle-orm";
import { D } from "@workspace/calc";
import { lockProduct, lockProductDate } from "./locks";
import { getConfiguredProductId } from "../middlewares/product-guard";

// ---------------------------------------------------------------------------
// Admin trade-cost editing.
//
// Only the *cost* legs of a trade may be edited (brokerage, B3 fees,
// emoluments, taxes, depository fees, IRRF, brokerage note ref). Never the
// economic identity of the trade (quantity / price / side / ticker / date /
// product / funding source). The edit is applied atomically together with its
// downstream snapshot effects (asset movement, position avgCost, broker cash)
// and a full before/after audit event.
//
// Cost total for asset-cost Δ purposes EXCLUDES IRRF (IRRF does not affect the
// asset cost basis). For sell trades, the broker-cash Δ includes IRRF because
// the withholding is debited from the broker account after the sale.
// ---------------------------------------------------------------------------

export const EDITABLE_COST_FIELDS = [
  "brokerage",
  "b3Fees",
  "emoluments",
  "taxes",
  "depositoryFees",
  "irrf",
  "brokerageNoteRef",
] as const;

export type TradeCostEditInput = {
  reason: string;
  brokerage?: string;
  b3Fees?: string;
  emoluments?: string;
  taxes?: string;
  depositoryFees?: string;
  irrf?: string;
  brokerageNoteRef?: string | null;
};

// Guard messages (exact, in Portuguese). Shared with the list view so canEdit /
// editBlockedReason use identical wording.
export const EDIT_BLOCK_MESSAGES = {
  dayClosed: "Operação em dia já fechado. Não é possível editar.",
  pendingInvestment:
    "Operação vinculada a aporte pendente. Edição não suportada.",
  laterTrades:
    "Existem operações posteriores neste ativo. Edição não suportada.",
} as const;

export class TradeEditError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const BROKER_ACCOUNT_NAME = "Broker";
const normalizeMoney = (value: string): string => D(value).toFixed(2);

// ---------------------------------------------------------------------------
// Test-only failpoint. Lets an integration test force a throw AFTER all
// intermediate writes (trades, asset_movement, position, cash) but BEFORE the
// transaction commits, to prove the whole edit rolls back atomically. Guarded
// by NODE_ENV=test exactly like the other seams in this codebase.
// ---------------------------------------------------------------------------
let _failAfterWritesForTests = false;

export function setEditFailAfterWritesForTests(on: boolean): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "setEditFailAfterWritesForTests is only available under NODE_ENV=test",
    );
  }
  _failAfterWritesForTests = on;
}

// Total editable cost EXCLUDING irrf.
const costTotalExclIrrf = (t: {
  brokerage: string;
  b3Fees: string;
  emoluments: string;
  taxes: string;
  depositoryFees: string;
}) =>
  D(t.brokerage)
    .plus(D(t.b3Fees))
    .plus(D(t.emoluments))
    .plus(D(t.taxes))
    .plus(D(t.depositoryFees));

type TradeCashProjection = {
  productId: string;
  id: string;
  side: string;
  quantity: string;
  grossPrice: string;
  brokerage: string;
  b3Fees: string;
  emoluments: string;
  taxes: string;
  depositoryFees: string;
  irrf: string;
};

export const expectedBrokerCashForTrade = (trade: TradeCashProjection) => {
  const gross = D(trade.quantity).times(D(trade.grossPrice));
  const costs = costTotalExclIrrf(trade);
  return trade.side === "buy"
    ? gross.plus(costs).negated()
    : gross.minus(costs).minus(D(trade.irrf));
};

const computeBrokerCashAdjustmentForAccount = async (
  txOrDb: Tx | typeof db,
  accountId: string,
  trade: TradeCashProjection,
) => {
  const movements = await txOrDb
    .select({ amount: cashMovements.amount })
    .from(cashMovements)
    .where(
      and(
        eq(cashMovements.productId, trade.productId),
        eq(cashMovements.accountId, accountId),
        eq(cashMovements.relatedEntityType, "trade"),
        eq(cashMovements.relatedEntityId, trade.id),
      ),
    );
  const actualCashForTrade = movements.reduce(
    (total, movement) => total.plus(D(movement.amount)),
    D("0"),
  );
  return expectedBrokerCashForTrade(trade).minus(actualCashForTrade);
};

/**
 * Signed Broker movement still required to make this trade's persisted cash
 * effects match its persisted costs. Used by the read model so the UI preview
 * can expose legacy IRRF values that were saved before IRRF affected cash.
 */
export const computePendingBrokerCashAdjustment = async (
  txOrDb: Tx | typeof db,
  trade: TradeCashProjection,
): Promise<string> => {
  const broker = (
    await txOrDb
      .select({ id: cashAccounts.id })
      .from(cashAccounts)
      .where(
        and(
          eq(cashAccounts.productId, trade.productId),
          eq(cashAccounts.name, BROKER_ACCOUNT_NAME),
        ),
      )
      .limit(1)
  )[0];
  if (!broker) return "0.00";
  return (
    await computeBrokerCashAdjustmentForAccount(txOrDb, broker.id, trade)
  ).toFixed(2);
};

/**
 * Compute the canEdit / editBlockedReason flags for a trade WITHOUT taking any
 * lock (read-only, for the list view). Uses the same guard predicates b–d as
 * the mutating path so the UI never offers an edit the backend would reject.
 */
export const computeEditability = async (
  txOrDb: Tx | typeof db,
  trade: {
    id: string;
    productId: string;
    assetId: string;
    tradeBusinessDate: string;
    fundedByPendingInvestmentId: string | null;
  },
): Promise<{ canEdit: boolean; editBlockedReason: string | null }> => {
  // Guard b — trade date on/before a closed daily_closing for this product.
  const closedOnOrBefore = await txOrDb
    .select({ businessDate: dailyClosings.businessDate })
    .from(dailyClosings)
    .where(
      and(
        eq(dailyClosings.productId, trade.productId),
        eq(dailyClosings.status, "closed"),
        gte(dailyClosings.businessDate, trade.tradeBusinessDate),
      ),
    )
    .limit(1);
  if (closedOnOrBefore[0]) {
    return { canEdit: false, editBlockedReason: EDIT_BLOCK_MESSAGES.dayClosed };
  }

  // Guard c — trade funded by a pending investment.
  if (trade.fundedByPendingInvestmentId !== null) {
    return {
      canEdit: false,
      editBlockedReason: EDIT_BLOCK_MESSAGES.pendingInvestment,
    };
  }

  // Guard d — later trade of the same product+asset.
  const later = await txOrDb
    .select({ id: trades.id })
    .from(trades)
    .where(
      and(
        eq(trades.productId, trade.productId),
        eq(trades.assetId, trade.assetId),
        gt(trades.tradeBusinessDate, trade.tradeBusinessDate),
      ),
    )
    .limit(1);
  if (later[0]) {
    return {
      canEdit: false,
      editBlockedReason: EDIT_BLOCK_MESSAGES.laterTrades,
    };
  }

  return { canEdit: true, editBlockedReason: null };
};

/**
 * Apply an admin edit to a trade's cost legs, atomically with its downstream
 * snapshot effects. Returns the updated trade and an adjustment summary.
 */
export const editTradeCosts = async (
  tradeId: string,
  input: TradeCostEditInput,
  actor: string,
) => {
  // Fetch the trade first (outside the tx) for the 404 and product-divergence
  // checks so we do not open a transaction for a request that cannot proceed.
  const existing = (
    await db.select().from(trades).where(eq(trades.id, tradeId)).limit(1)
  )[0];
  if (!existing) {
    throw new TradeEditError("trade_not_found", 404, "Operação não encontrada.");
  }

  // irrf may only be edited for sell trades.
  if (input.irrf !== undefined && existing.side !== "sell") {
    throw new TradeEditError(
      "irrf_not_allowed",
      400,
      "IRRF só pode ser informado em operações de venda (sell).",
    );
  }

  // The trade must belong to the configured product.
  const configured = getConfiguredProductId();
  if (existing.productId !== configured) {
    throw new TradeEditError(
      "product_mismatch",
      409,
      "Operação pertence a outro produto. Edição não permitida.",
    );
  }

  return db.transaction(async (tx) => {
    // Serialize snapshot writers: product lock, then the date lock for this
    // trade's business date.
    await lockProduct(tx, existing.productId);
    await lockProductDate(tx, existing.productId, existing.tradeBusinessDate);

    // Re-fetch under lock to guard against concurrent mutation.
    const trade = (
      await tx.select().from(trades).where(eq(trades.id, tradeId)).limit(1)
    )[0];
    if (!trade) {
      throw new TradeEditError(
        "trade_not_found",
        404,
        "Operação não encontrada.",
      );
    }
    if (trade.productId !== configured) {
      throw new TradeEditError(
        "product_mismatch",
        409,
        "Operação pertence a outro produto. Edição não permitida.",
      );
    }

    // Guard b — day already closed.
    const closedOnOrBefore = await tx
      .select({ businessDate: dailyClosings.businessDate })
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.productId, trade.productId),
          eq(dailyClosings.status, "closed"),
          gte(dailyClosings.businessDate, trade.tradeBusinessDate),
        ),
      )
      .limit(1);
    if (closedOnOrBefore[0]) {
      throw new TradeEditError("day_closed", 409, EDIT_BLOCK_MESSAGES.dayClosed);
    }

    // Guard c — funded by a pending investment.
    if (trade.fundedByPendingInvestmentId !== null) {
      throw new TradeEditError(
        "pending_investment",
        409,
        EDIT_BLOCK_MESSAGES.pendingInvestment,
      );
    }

    // Guard d — later trade of the same product+asset.
    const later = await tx
      .select({ id: trades.id })
      .from(trades)
      .where(
        and(
          eq(trades.productId, trade.productId),
          eq(trades.assetId, trade.assetId),
          gt(trades.tradeBusinessDate, trade.tradeBusinessDate),
        ),
      )
      .limit(1);
    if (later[0]) {
      throw new TradeEditError(
        "later_trades",
        409,
        EDIT_BLOCK_MESSAGES.laterTrades,
      );
    }

    // Build the new trade cost values (only overwrite what was supplied).
    const nextCosts = {
      brokerage: normalizeMoney(input.brokerage ?? trade.brokerage),
      b3Fees: normalizeMoney(input.b3Fees ?? trade.b3Fees),
      emoluments: normalizeMoney(input.emoluments ?? trade.emoluments),
      taxes: normalizeMoney(input.taxes ?? trade.taxes),
      depositoryFees: normalizeMoney(
        input.depositoryFees ?? trade.depositoryFees,
      ),
      irrf: normalizeMoney(input.irrf ?? trade.irrf),
    };
    const nextBrokerageNoteRef =
      input.brokerageNoteRef !== undefined
        ? input.brokerageNoteRef
        : trade.brokerageNoteRef;

    const oldTotal = costTotalExclIrrf(trade);
    const newTotal = costTotalExclIrrf(nextCosts);
    const delta = newTotal.minus(oldTotal);

    // ---- update trades ----
    const [updatedTrade] = await tx
      .update(trades)
      .set({
        brokerage: nextCosts.brokerage,
        b3Fees: nextCosts.b3Fees,
        emoluments: nextCosts.emoluments,
        taxes: nextCosts.taxes,
        depositoryFees: nextCosts.depositoryFees,
        irrf: nextCosts.irrf,
        brokerageNoteRef: nextBrokerageNoteRef ?? null,
      })
      .where(eq(trades.id, trade.id))
      .returning();
    if (!updatedTrade) {
      throw new TradeEditError(
        "internal_error",
        500,
        "Falha ao atualizar a operação.",
      );
    }

    // ---- update the trade's single asset_movement (costsTotal) ----
    const movements = await tx
      .select()
      .from(assetMovements)
      .where(eq(assetMovements.tradeId, trade.id));
    if (movements.length !== 1) {
      throw new TradeEditError(
        "inconsistent_movements",
        500,
        "Inconsistência: a operação não possui exatamente um movimento de ativo.",
      );
    }
    await tx
      .update(assetMovements)
      .set({ costsTotal: newTotal.toFixed(2) })
      .where(eq(assetMovements.id, movements[0]!.id));

    // ---- update asset_positions.avgCost (quantity unchanged) ----
    // Sales never change average cost. This also allows editing the final sale
    // after it has reduced the position quantity to zero.
    const pos = (
      await tx
        .select()
        .from(assetPositions)
        .where(
          and(
            eq(assetPositions.productId, trade.productId),
            eq(assetPositions.assetId, trade.assetId),
          ),
        )
        .limit(1)
    )[0];
    if (!pos) {
      throw new TradeEditError(
        "inconsistent_position",
        500,
        "Inconsistência: posição do ativo não encontrada.",
      );
    }
    let newAvgCost = D(pos.avgCost);
    if (trade.side === "buy") {
      const posQty = D(pos.quantity);
      if (posQty.eq(0)) {
        throw new TradeEditError(
          "inconsistent_position_quantity",
          500,
          "Inconsistência: quantidade da posição é zero; não é possível ajustar o custo médio.",
        );
      }
      newAvgCost = newAvgCost.plus(delta.div(posQty));
      await tx
        .update(assetPositions)
        .set({ avgCost: newAvgCost.toFixed(8) })
        .where(
          and(
            eq(assetPositions.productId, trade.productId),
            eq(assetPositions.assetId, trade.assetId),
          ),
        );
    }

    // ---- broker cash: reconcile persisted trade costs against actual cash ----
    let newBrokerBalance: string;
    const broker = (
      await tx
        .select()
        .from(cashAccounts)
        .where(
          and(
            eq(cashAccounts.productId, trade.productId),
            eq(cashAccounts.name, BROKER_ACCOUNT_NAME),
          ),
        )
        .limit(1)
    )[0];

    if (!broker) {
      throw new TradeEditError(
        "broker_account_missing",
        500,
        "Inconsistência: conta Broker do produto não encontrada.",
      );
    }

    // Comparing the target contribution with all persisted trade movements is
    // idempotent and repairs legacy sells whose IRRF was saved but not debited.
    const cashAmount = await computeBrokerCashAdjustmentForAccount(tx, broker.id, {
      ...trade,
      ...nextCosts,
    });
    if (!cashAmount.eq(0)) {
      await tx.insert(cashMovements).values({
        productId: trade.productId,
        accountId: broker.id,
        amount: cashAmount.toFixed(2),
        reason: "trade_cost_adjustment",
        relatedEntityType: "trade",
        relatedEntityId: trade.id,
        businessDate: trade.tradeBusinessDate,
        createdBy: actor,
      });
      const updatedBalance = D(broker.currentBalance).plus(cashAmount);
      await tx
        .update(cashAccounts)
        .set({ currentBalance: updatedBalance.toFixed(2) })
        .where(eq(cashAccounts.id, broker.id));
      newBrokerBalance = updatedBalance.toFixed(2);
    } else {
      newBrokerBalance = D(broker.currentBalance).toFixed(2);
    }

    // ---- audit event with full before/after ----
    await tx.insert(auditEvents).values({
      actor,
      entityType: "trade",
      entityId: trade.id,
      action: "trade.costs_edited",
      before: trade,
      after: updatedTrade,
      reason: input.reason,
    });

    // Test-only failpoint: throw after ALL writes (including audit) to prove
    // the entire transaction rolls back atomically.
    if (_failAfterWritesForTests) {
      throw new Error("forced test failure after writes");
    }

    return {
      trade: updatedTrade,
      adjustment: {
        deltaCost: delta.toFixed(2),
        newAvgCost: newAvgCost.toFixed(8),
        newBrokerBalance,
      },
    };
  });
};
