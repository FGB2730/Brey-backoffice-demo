import { db, unitLedger, fxPartnerUserPositionsSnapshot } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";

type LedgerTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Source-of-truth read: derive a user's outstanding/blocked/available units
 * by aggregating the append-only unit_ledger. Never reads the snapshot.
 */
export const deriveUserPositionFromLedger = async (
  tx: LedgerTx,
  productId: string,
  fxPartnerUserId: string,
): Promise<{ outstanding: number; blocked: number; available: number }> => {
  const rows = await tx
    .select({
      outstanding: sql<string>`COALESCE(SUM(${unitLedger.unitsDeltaOutstanding}), 0)`,
      blocked: sql<string>`COALESCE(SUM(${unitLedger.unitsDeltaBlocked}), 0)`,
    })
    .from(unitLedger)
    .where(
      and(eq(unitLedger.productId, productId), eq(unitLedger.fxPartnerUserId, fxPartnerUserId)),
    );
  const outstanding = Number(rows[0]?.outstanding ?? "0");
  const blocked = Number(rows[0]?.blocked ?? "0");
  return { outstanding, blocked, available: outstanding - blocked };
};

/**
 * Recompute fx_partner_user_positions_snapshot for one user purely from the ledger
 * and upsert. The snapshot is a derived cache; this is the only sanctioned
 * way to write to it.
 */
export const syncSnapshotFromLedger = async (
  tx: LedgerTx,
  productId: string,
  fxPartnerUserId: string,
): Promise<void> => {
  const { outstanding, blocked, available } = await deriveUserPositionFromLedger(
    tx,
    productId,
    fxPartnerUserId,
  );
  await tx
    .insert(fxPartnerUserPositionsSnapshot)
    .values({
      productId,
      fxPartnerUserId,
      unitsTotal: outstanding.toFixed(8),
      unitsBlocked: blocked.toFixed(8),
      unitsAvailable: available.toFixed(8),
    })
    .onConflictDoUpdate({
      target: [fxPartnerUserPositionsSnapshot.productId, fxPartnerUserPositionsSnapshot.fxPartnerUserId],
      set: {
        unitsTotal: outstanding.toFixed(8),
        unitsBlocked: blocked.toFixed(8),
        unitsAvailable: available.toFixed(8),
      },
    });
};
