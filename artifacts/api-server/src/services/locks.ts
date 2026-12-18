import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Single-writer guarantee for a (product, businessDate) pair using a
 * transaction-scoped Postgres advisory lock. Any closing flow and any mutation
 * whose state lands in a given (product, businessDate) must take this lock
 * before reading or writing. Locks are released automatically at tx end.
 *
 * Always acquire locks in lexicographic order of (productId|date) within a
 * transaction that takes more than one, to avoid deadlocks.
 */
/**
 * Product-global serialization lock. Closings and fee payments for the same
 * product must take this lock first so that cross-date interleavings (e.g. a
 * fee payment on D while a closing on D+1 is reading cashAccounts/feePayments)
 * cannot produce mixed snapshots. Always acquired BEFORE any (product, date)
 * lock to keep a stable acquisition order.
 */
export const lockProduct = async (
  tx: Tx,
  productId: string,
): Promise<void> => {
  await tx.execute(sql`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${"product:" + productId}, 0)
    )
  `);
};

export const lockProductDate = async (
  tx: Tx,
  productId: string,
  businessDate: string,
): Promise<void> => {
  await tx.execute(sql`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${"closing:" + productId + "|" + businessDate}, 0)
    )
  `);
};

/**
 * Acquire multiple (product, date) locks in a stable order within the same
 * transaction. Use this when a single operation touches more than one
 * business date (e.g. a redemption event whose request/cotization/payment
 * dates differ).
 */
export const lockProductDates = async (
  tx: Tx,
  productId: string,
  businessDates: string[],
): Promise<void> => {
  const uniqueSorted = Array.from(new Set(businessDates)).sort();
  for (const d of uniqueSorted) {
    await lockProductDate(tx, productId, d);
  }
};
