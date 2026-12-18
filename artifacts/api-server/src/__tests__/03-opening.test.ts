import { describe, it, expect, beforeAll } from "vitest";
import { db, unitLedger, cashMovements, cashAccounts, fxPartnerUserPositionsSnapshot } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";

describe("03 — Opening balances generate ledger snapshots", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-01-31");
  });

  it("seeds unit_ledger, cash_accounts, cash_movements and snapshot", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      cashAmount: "10000.00",
      userPositions: [
        { fxPartnerUserId: "u-A", unitsTotal: "6000" },
        { fxPartnerUserId: "u-B", unitsTotal: "4000" },
      ],
    });

    const ledger = await db.select().from(unitLedger).where(eq(unitLedger.productId, product.id));
    expect(ledger).toHaveLength(2);
    expect(ledger.every((l) => l.movementType === "opening_balance")).toBe(true);
    const totalUnits = ledger.reduce((acc, l) => acc + Number(l.unitsDeltaOutstanding), 0);
    expect(totalUnits).toBe(10000);
    expect(ledger.every((l) => Number(l.unitsDeltaBlocked) === 0)).toBe(true);

    const accounts = await db.select().from(cashAccounts).where(eq(cashAccounts.productId, product.id));
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!.currentBalance).toBe("10000.00");

    const movs = await db.select().from(cashMovements).where(eq(cashMovements.productId, product.id));
    expect(movs).toHaveLength(1);
    expect(movs[0]!.reason).toBe("opening_balance");

    const snapA = await db
      .select()
      .from(fxPartnerUserPositionsSnapshot)
      .where(
        and(
          eq(fxPartnerUserPositionsSnapshot.productId, product.id),
          eq(fxPartnerUserPositionsSnapshot.fxPartnerUserId, "u-A"),
        ),
      );
    expect(snapA[0]!.unitsTotal).toBe("6000.00000000");
    expect(snapA[0]!.unitsBlocked).toBe("0.00000000");
  });
});
