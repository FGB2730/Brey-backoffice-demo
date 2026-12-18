import { db, assets, assetPositions, assetPrices, dailyClosings } from "@workspace/db";
import { and, eq, gte, sql } from "drizzle-orm";
import { lockProduct, lockProductDate } from "./locks";

// Thrown when a price write targets a date that would invalidate an
// already-closed snapshot. Carries an HTTP status so the route can map it.
export class PriceValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 409,
  ) {
    super(message);
  }
}

export const setAssetPrice = async (params: {
  productId?: string;
  ticker: string;
  businessDate: string;
  closePrice: string;
  source?: string;
}) => {
  return db.transaction(async (tx) => {
    // Prices feed the closing for businessDate. Always serialize against any
    // concurrent closing on every product that currently holds this asset by
    // taking the (product, businessDate) advisory lock on each, sorted to
    // avoid deadlocks. If a productId is explicitly provided we also lock
    // that one (covers products that may not yet hold the asset).
    const existingAsset = (
      await tx.select().from(assets).where(eq(assets.ticker, params.ticker)).limit(1)
    )[0];
    const productIds = new Set<string>();
    if (params.productId) productIds.add(params.productId);
    if (existingAsset) {
      const holders = await tx
        .select({ productId: assetPositions.productId })
        .from(assetPositions)
        .where(eq(assetPositions.assetId, existingAsset.id));
      for (const h of holders) productIds.add(h.productId);
    }
    // Take the product-global lock first (same order the closing flow uses) so
    // that a concurrent closing on ANY date for the same product serializes
    // against this price mutation, closing the cross-date TOCTOU window where a
    // closing on a later date could commit between the guard check and write.
    for (const pid of [...productIds].sort()) {
      await lockProduct(tx, pid);
    }
    for (const pid of [...productIds].sort()) {
      await lockProductDate(tx, pid, params.businessDate);
    }
    // Guard: a price feeds the closing for businessDate. If any product that
    // holds this asset already has a closed daily_closing on or after this
    // date, accepting the price would silently corrupt that historical
    // snapshot. The operator must reopen / reprocess the closing explicitly.
    for (const pid of [...productIds].sort()) {
      const conflictingClosing = await tx
        .select({ businessDate: dailyClosings.businessDate })
        .from(dailyClosings)
        .where(
          and(
            eq(dailyClosings.productId, pid),
            eq(dailyClosings.status, "closed"),
            gte(dailyClosings.businessDate, params.businessDate),
          ),
        )
        .limit(1);
      if (conflictingClosing[0]) {
        throw new PriceValidationError(
          "date_already_closed",
          `O dia ${params.businessDate} já foi fechado para um produto que detém ${params.ticker}. Para alterar o preço nessa data, será necessário reabrir/reprocessar o fechamento explicitamente.`,
        );
      }
    }
    let asset = (await tx.select().from(assets).where(eq(assets.ticker, params.ticker)).limit(1))[0];
    if (!asset) {
      const [a] = await tx.insert(assets).values({ ticker: params.ticker, kind: "etf" }).returning();
      if (!a) throw new Error("failed to insert asset");
      asset = a;
    }
    const existing = (
      await tx
        .select()
        .from(assetPrices)
        .where(and(eq(assetPrices.assetId, asset.id), eq(assetPrices.businessDate, params.businessDate)))
        .limit(1)
    )[0];
    if (existing) {
      await tx
        .update(assetPrices)
        .set({ closePrice: params.closePrice, source: params.source ?? "manual" })
        .where(eq(assetPrices.id, existing.id));
      return { id: existing.id, ticker: params.ticker, businessDate: params.businessDate, closePrice: params.closePrice, source: params.source ?? "manual" };
    }
    const [row] = await tx
      .insert(assetPrices)
      .values({
        assetId: asset.id,
        businessDate: params.businessDate,
        closePrice: params.closePrice,
        source: params.source ?? "manual",
      })
      .returning();
    if (!row) throw new Error("failed to insert price");
    return { id: row.id, ticker: params.ticker, businessDate: row.businessDate, closePrice: row.closePrice, source: row.source };
  });
};

export const getAssetPrice = async (ticker: string, businessDate: string): Promise<string | null> => {
  const [asset] = await db.select().from(assets).where(eq(assets.ticker, ticker)).limit(1);
  if (!asset) return null;
  const [row] = await db
    .select()
    .from(assetPrices)
    .where(and(eq(assetPrices.assetId, asset.id), eq(assetPrices.businessDate, businessDate)))
    .limit(1);
  return row?.closePrice ?? null;
};

// Suppress unused sql warning
void sql;
