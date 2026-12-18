import {
  db,
  openingBalances,
  unitLedger,
  cashAccounts,
  cashMovements,
  assets,
  assetPositions,
  assetMovements,
  fxPartnerUserPositionsSnapshot,
  dailyClosings,
} from "@workspace/db";
import { eq, and, gte } from "drizzle-orm";
import { lockProduct, lockProductDate } from "./locks";

// Thrown when opening balances are (re)loaded after a closing exists.
export class OpeningBalanceValidationError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

type CashEntry = { accountName: string; amount: string };
type AssetEntry = { ticker: string; quantity: string; avgCost: string };
type UserEntry = { fxPartnerUserId: string; unitsTotal: string };

export type OpeningBalanceParams = {
  productId: string;
  effectiveBusinessDate: string;
  openingCota: string;
  openingUnitsOutstanding: string;
  openingPostBatchEconomicNav: string;
  openingFeePayable?: string;
  openingResidual?: string;
  openingCashByAccount: CashEntry[];
  openingAssetPositions: AssetEntry[];
  openingUserPositions: UserEntry[];
  notes?: string | null;
};

export const loadOpeningBalances = async (params: OpeningBalanceParams) => {
  return db.transaction(async (tx) => {
    // Serialize opening-balance load vs. any closing for this product. Take the
    // product-global lock first (matching the closing flow's lock order) so a
    // concurrent closing on a later date cannot race past the date guard below.
    await lockProduct(tx, params.productId);
    await lockProductDate(tx, params.productId, params.effectiveBusinessDate);

    // Guard: opening balances seed the start of the closing chain. If any
    // closed daily_closing already exists on or after the effective date,
    // (re)loading the opening would corrupt that historical snapshot.
    const conflictingClosing = await tx
      .select({ businessDate: dailyClosings.businessDate })
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.productId, params.productId),
          eq(dailyClosings.status, "closed"),
          gte(dailyClosings.businessDate, params.effectiveBusinessDate),
        ),
      )
      .limit(1);
    if (conflictingClosing[0]) {
      throw new OpeningBalanceValidationError(
        "date_already_closed",
        "Existem fechamentos confirmados nesta data ou após. O saldo de abertura não pode ser carregado ou substituído após o primeiro fechamento.",
      );
    }

    // 1. Insert opening_balances row.
    const [ob] = await tx
      .insert(openingBalances)
      .values({
        productId: params.productId,
        effectiveBusinessDate: params.effectiveBusinessDate,
        openingCota: params.openingCota,
        openingUnitsOutstanding: params.openingUnitsOutstanding,
        openingPostBatchEconomicNav: params.openingPostBatchEconomicNav,
        openingFeePayable: params.openingFeePayable ?? "0",
        openingResidual: params.openingResidual ?? "0",
        openingCashByAccount: params.openingCashByAccount,
        openingAssetPositions: params.openingAssetPositions,
        openingUserPositions: params.openingUserPositions,
        notes: params.notes ?? null,
      })
      .returning();
    if (!ob) throw new Error("failed to insert opening balance");

    // 2. Seed cash_accounts + cash_movements.
    for (const c of params.openingCashByAccount) {
      const existingAcct = await tx
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, params.productId), eq(cashAccounts.name, c.accountName)))
        .limit(1);
      let accountId: string;
      if (existingAcct[0]) {
        accountId = existingAcct[0].id;
        await tx.update(cashAccounts).set({ currentBalance: c.amount }).where(eq(cashAccounts.id, accountId));
      } else {
        const [acct] = await tx
          .insert(cashAccounts)
          .values({
            productId: params.productId,
            name: c.accountName,
            kind: c.accountName.toLowerCase().includes("transitional") ? "transitional_investments" : "bank",
            currentBalance: c.amount,
          })
          .returning();
        if (!acct) throw new Error("failed to insert cash account");
        accountId = acct.id;
      }
      await tx.insert(cashMovements).values({
        productId: params.productId,
        accountId,
        amount: c.amount,
        reason: "opening_balance",
        businessDate: params.effectiveBusinessDate,
        createdBy: "system",
      });
    }

    // 3. Seed assets + asset_positions + asset_movements.
    for (const a of params.openingAssetPositions) {
      const existingAsset = await tx.select().from(assets).where(eq(assets.ticker, a.ticker)).limit(1);
      let assetId: string;
      if (existingAsset[0]) {
        assetId = existingAsset[0].id;
      } else {
        const [ast] = await tx
          .insert(assets)
          .values({ ticker: a.ticker, kind: "etf" })
          .returning();
        if (!ast) throw new Error("failed to insert asset");
        assetId = ast.id;
      }
      await tx
        .insert(assetPositions)
        .values({ productId: params.productId, assetId, quantity: a.quantity, avgCost: a.avgCost })
        .onConflictDoUpdate({
          target: [assetPositions.productId, assetPositions.assetId],
          set: { quantity: a.quantity, avgCost: a.avgCost },
        });
      await tx.insert(assetMovements).values({
        productId: params.productId,
        assetId,
        movementType: "opening_balance",
        quantity: a.quantity,
        unitPrice: a.avgCost,
        businessDate: params.effectiveBusinessDate,
        createdBy: "system",
      });
    }

    // 4. Seed unit_ledger (opening_balance) + fxPartnerUserPositionsSnapshot.
    for (const u of params.openingUserPositions) {
      await tx.insert(unitLedger).values({
        productId: params.productId,
        fxPartnerUserId: u.fxPartnerUserId,
        movementType: "opening_balance",
        unitsDeltaOutstanding: u.unitsTotal,
        unitsDeltaBlocked: "0",
        businessDate: params.effectiveBusinessDate,
        cotaUsed: params.openingCota,
        reason: "opening_balance",
        createdBy: "system",
      });
      await tx
        .insert(fxPartnerUserPositionsSnapshot)
        .values({
          productId: params.productId,
          fxPartnerUserId: u.fxPartnerUserId,
          unitsTotal: u.unitsTotal,
          unitsBlocked: "0",
          unitsAvailable: u.unitsTotal,
        })
        .onConflictDoUpdate({
          target: [fxPartnerUserPositionsSnapshot.productId, fxPartnerUserPositionsSnapshot.fxPartnerUserId],
          set: {
            unitsTotal: u.unitsTotal,
            unitsBlocked: "0",
            unitsAvailable: u.unitsTotal,
          },
        });
    }

    return ob;
  });
};
