import {
  db,
  assets,
  trades,
  assetMovements,
  assetPositions,
  cashAccounts,
  cashMovements,
  pendingInvestmentAllocations,
  investmentRequests,
  dailyClosings,
} from "@workspace/db";
import { eq, and, gte, isNull } from "drizzle-orm";
import { D } from "@workspace/calc";
import { lockProduct, lockProductDate } from "./locks";
import { expectedBrokerCashForTrade } from "./trade-editing";
import { getConfiguredProductId } from "../middlewares/product-guard";

export type TradeInputDto = {
  productId: string;
  ticker: string;
  side: "buy" | "sell";
  quantity: string;
  grossPrice: string;
  brokerage?: string;
  b3Fees?: string;
  emoluments?: string;
  taxes?: string;
  depositoryFees?: string;
  irrf?: string;
  tradeBusinessDate: string;
  brokerageNoteRef?: string | null;
  fundedByPendingInvestmentId?: string | null;
  brokerCashAccountName?: string; // for cash movement; default "Broker"
};

export class TradeValidationError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

/**
 * Thrown when a pending investment referenced in a trade belongs to a product
 * other than the one configured in BREY_PRODUCT_ID.  Maps to HTTP 403 at the
 * route layer.  Never includes data from the foreign record.
 */
export class TradeProductAccessError extends Error {
  constructor() {
    super("product_access_denied");
  }
}

const emptyToNull = (v: string | null | undefined): string | null => {
  if (v == null) return null;
  const trimmed = String(v).trim();
  return trimmed.length === 0 ? null : trimmed;
};

export const registerTrade = async (input: TradeInputDto) => {
  // Normalize empty strings to null for nullable columns so the postgres
  // driver does not try to coerce "" into uuid/etc. Validate basic numerics
  // up front so the operator gets an actionable message instead of an opaque
  // "Failed query" 500.
  const cleaned: TradeInputDto = {
    ...input,
    brokerageNoteRef: emptyToNull(input.brokerageNoteRef),
    fundedByPendingInvestmentId: emptyToNull(input.fundedByPendingInvestmentId),
  };
  const qtyNum = Number(cleaned.quantity);
  const priceNum = Number(cleaned.grossPrice);
  if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
    throw new TradeValidationError("invalid_quantity", "quantity must be > 0");
  }
  if (!Number.isFinite(priceNum) || priceNum <= 0) {
    throw new TradeValidationError("invalid_price", "grossPrice must be > 0");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned.tradeBusinessDate)) {
    throw new TradeValidationError("invalid_date", "tradeBusinessDate must be YYYY-MM-DD");
  }
  return db.transaction(async (tx) => {
    // cashAccounts/assetPositions are shared across dates. Take the global
    // product lock before the date lock to serialize every snapshot writer.
    await lockProduct(tx, cleaned.productId);
    await lockProductDate(tx, cleaned.productId, cleaned.tradeBusinessDate);

    // Guard: block any trade whose tradeBusinessDate falls on or before an
    // already-closed date for this product.  The engine reads current
    // assetPositions / cashAccounts without date filtering, so accepting a
    // backdated trade after a closing would silently corrupt historical
    // snapshots.  The operator must reopen / reprocess the closing explicitly.
    const conflictingClosing = await tx
      .select({ businessDate: dailyClosings.businessDate })
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.productId, cleaned.productId),
          eq(dailyClosings.status, "closed"),
          gte(dailyClosings.businessDate, cleaned.tradeBusinessDate),
        ),
      )
      .limit(1);
    if (conflictingClosing[0]) {
      throw new TradeValidationError(
        "date_already_closed",
        `O dia ${cleaned.tradeBusinessDate} já foi fechado. Para corrigir uma operação nessa data, será necessário reabrir/reprocessar o fechamento explicitamente.`,
      );
    }

    // -------------------------------------------------------------------------
    // Cross-product guard for fundedByPendingInvestmentId
    // Performed here — BEFORE any financial write — so that a cross-product
    // spoof cannot partially mutate trades, cash or positions.
    // The investment request is fetched once and stored; the allocation block
    // below reuses it without a second SELECT.
    // -------------------------------------------------------------------------
    let prefetchedIr: typeof investmentRequests.$inferSelect | undefined;
    if (cleaned.fundedByPendingInvestmentId && cleaned.side === "buy") {
      const ir = (
        await tx
          .select()
          .from(investmentRequests)
          .where(eq(investmentRequests.id, cleaned.fundedByPendingInvestmentId))
          .limit(1)
      )[0];
      if (!ir) {
        throw new TradeValidationError(
          "pending_investment_not_found",
          `pending investment ${cleaned.fundedByPendingInvestmentId} not found`,
        );
      }
      // Guard 1: the investment must belong to the same product as the trade.
      // Guard 2: the investment must belong to the configured BREY_PRODUCT_ID.
      // Both are required; guard 2 is defence-in-depth independent of the
      // route-level product check on trade.productId.
      const configured = getConfiguredProductId();
      if (ir.productId !== cleaned.productId || ir.productId !== configured) {
        throw new TradeProductAccessError();
      }
      prefetchedIr = ir;
    }

    let asset = (await tx.select().from(assets).where(eq(assets.ticker, cleaned.ticker)).limit(1))[0];
    if (!asset) {
      const [a] = await tx.insert(assets).values({ ticker: cleaned.ticker, kind: "etf" }).returning();
      if (!a) throw new Error("failed to insert asset");
      asset = a;
    }

    const qty = D(cleaned.quantity);
    const gross = qty.times(D(cleaned.grossPrice));
    const costs = D(cleaned.brokerage ?? "0")
      .plus(D(cleaned.b3Fees ?? "0"))
      .plus(D(cleaned.emoluments ?? "0"))
      .plus(D(cleaned.taxes ?? "0"))
      .plus(D(cleaned.depositoryFees ?? "0"));

    const [tr] = await tx
      .insert(trades)
      .values({
        productId: cleaned.productId,
        assetId: asset.id,
        side: cleaned.side,
        quantity: cleaned.quantity,
        grossPrice: cleaned.grossPrice,
        brokerage: cleaned.brokerage ?? "0",
        b3Fees: cleaned.b3Fees ?? "0",
        emoluments: cleaned.emoluments ?? "0",
        taxes: cleaned.taxes ?? "0",
        depositoryFees: cleaned.depositoryFees ?? "0",
        irrf: cleaned.irrf ?? "0",
        tradeBusinessDate: cleaned.tradeBusinessDate,
        brokerageNoteRef: cleaned.brokerageNoteRef ?? null,
        fundedByPendingInvestmentId: cleaned.fundedByPendingInvestmentId ?? null,
      })
      .returning();
    if (!tr) throw new Error("failed to insert trade");

    // Asset movement
    await tx.insert(assetMovements).values({
      productId: input.productId,
      assetId: asset.id,
      movementType: input.side,
      quantity: input.side === "buy" ? input.quantity : `-${input.quantity}`,
      unitPrice: input.grossPrice,
      grossAmount: gross.toFixed(2),
      costsTotal: costs.toFixed(2),
      tradeId: tr.id,
      businessDate: input.tradeBusinessDate,
      reason: `trade_${input.side}`,
      createdBy: "system",
    });

    // Position update
    const existingPos = (
      await tx
        .select()
        .from(assetPositions)
        .where(and(eq(assetPositions.productId, input.productId), eq(assetPositions.assetId, asset.id)))
        .limit(1)
    )[0];
    const currentQty = D(existingPos?.quantity ?? "0");
    const newQty = input.side === "buy" ? currentQty.plus(qty) : currentQty.minus(qty);
    const currentAvg = D(existingPos?.avgCost ?? "0");
    let newAvg = currentAvg;
    if (input.side === "buy" && newQty.gt(0)) {
      const totalCost = currentQty.times(currentAvg).plus(gross.plus(costs));
      newAvg = totalCost.div(newQty);
    }
    if (existingPos) {
      await tx
        .update(assetPositions)
        .set({ quantity: newQty.toFixed(8), avgCost: newAvg.toFixed(8) })
        .where(and(eq(assetPositions.productId, input.productId), eq(assetPositions.assetId, asset.id)));
    } else {
      await tx
        .insert(assetPositions)
        .values({ productId: input.productId, assetId: asset.id, quantity: newQty.toFixed(8), avgCost: newAvg.toFixed(8) });
    }

    // Cash movement (broker account)
    const brokerName = input.brokerCashAccountName ?? "Broker";
    let brokerAcct = (
      await tx
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, input.productId), eq(cashAccounts.name, brokerName)))
        .limit(1)
    )[0];
    if (!brokerAcct) {
      const [a] = await tx
        .insert(cashAccounts)
        .values({ productId: input.productId, name: brokerName, kind: "broker", currentBalance: "0" })
        .returning();
      if (!a) throw new Error("failed to insert broker account");
      brokerAcct = a;
    }
    const cashDelta = expectedBrokerCashForTrade(tr);
    await tx.insert(cashMovements).values({
      productId: input.productId,
      accountId: brokerAcct.id,
      amount: cashDelta.toFixed(2),
      reason: `trade_${input.side}`,
      relatedEntityType: "trade",
      relatedEntityId: tr.id,
      businessDate: input.tradeBusinessDate,
      createdBy: "system",
    });
    await tx
      .update(cashAccounts)
      .set({ currentBalance: D(brokerAcct.currentBalance).plus(cashDelta).toFixed(2) })
      .where(eq(cashAccounts.id, brokerAcct.id));

    // Pending allocation management when the trade is funded by a pending investment.
    // The cash allocation created at event registration must be split:
    //   - used portion  → new asset allocation (excluded from NAV until cotization)
    //   - residual      → new cash allocation  (excluded from NAV until cotization)
    // The original cash allocation(s) are released (consumed by the trade).
    // Note: prefetchedIr was fetched and validated (product guard) earlier in
    // this transaction, before any financial writes.
    if (cleaned.fundedByPendingInvestmentId && cleaned.side === "buy") {
      // ir is guaranteed to exist and belong to the correct product — see
      // the early guard above.
      const ir = prefetchedIr!;

      const tradeCost = gross.plus(costs);

      // Find all open cash allocations for this pending investment.
      const openCashAllocs = await tx
        .select()
        .from(pendingInvestmentAllocations)
        .where(
          and(
            eq(pendingInvestmentAllocations.investmentRequestId, cleaned.fundedByPendingInvestmentId),
            eq(pendingInvestmentAllocations.allocationType, "cash"),
            isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
          ),
        );

      const totalOpenCash = openCashAllocs.reduce(
        (acc, a) => acc.plus(D(a.amountBrlAtAllocation)),
        D("0"),
      );

      if (totalOpenCash.lt(tradeCost)) {
        throw new TradeValidationError(
          "insufficient_pending_cash",
          `Caixa pendente disponível (R$ ${totalOpenCash.toFixed(2)}) é menor que o custo do negócio (R$ ${tradeCost.toFixed(2)})`,
        );
      }

      // Release the consumed cash allocations.
      for (const alloc of openCashAllocs) {
        await tx
          .update(pendingInvestmentAllocations)
          .set({ releasedAtBusinessDate: cleaned.tradeBusinessDate })
          .where(eq(pendingInvestmentAllocations.id, alloc.id));
      }

      // Create asset allocation for the deployed portion.
      await tx.insert(pendingInvestmentAllocations).values({
        productId: cleaned.productId,
        investmentRequestId: cleaned.fundedByPendingInvestmentId,
        allocationType: "asset",
        assetTicker: cleaned.ticker,
        assetQuantity: cleaned.quantity,
        amountBrlAtAllocation: tradeCost.toFixed(2),
        createdAtBusinessDate: cleaned.tradeBusinessDate,
        reason: "deployed_pending_investment",
      });

      // If residual cash remains, keep it as a pending cash allocation.
      const residual = totalOpenCash.minus(tradeCost);
      if (residual.gt(D("0"))) {
        const bankAcct = (
          await tx
            .select()
            .from(cashAccounts)
            .where(
              and(
                eq(cashAccounts.productId, cleaned.productId),
                eq(cashAccounts.kind, "bank"),
              ),
            )
            .limit(1)
        )[0];
        await tx.insert(pendingInvestmentAllocations).values({
          productId: cleaned.productId,
          investmentRequestId: cleaned.fundedByPendingInvestmentId,
          allocationType: "cash",
          cashAccountId: bankAcct?.id ?? null,
          amountBrlAtAllocation: residual.toFixed(2),
          createdAtBusinessDate: cleaned.tradeBusinessDate,
          reason: "cash_residual_after_trade",
        });
      }
    }

    return tr;
  });
};
