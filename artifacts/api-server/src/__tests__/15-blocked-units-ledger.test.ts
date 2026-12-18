import { describe, it, expect, beforeAll } from "vitest";
import { db, unitLedger, redemptionRequests } from "@workspace/db";
import { eq, and, asc } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import {
  registerEvent,
  cancelRedemption,
  InsufficientAvailableUnitsError,
} from "../services/events";
import { runAndPersistClosing } from "../services/closing";

/**
 * Proves that blocked units are an append-only ledger source of truth:
 *   - blocking appends a row with units_delta_blocked = +X (outstanding unchanged)
 *   - double-blocking beyond available is rejected using ONLY the ledger
 *   - cancellation before cotization appends an unblock row (-X blocked)
 *   - redemption burn appends a row with both deltas = -X
 * Per-user available units can be replayed from the ledger at any point.
 */
const replay = (
  rows: Array<{
    fxPartnerUserId: string;
    unitsDeltaOutstanding: string;
    unitsDeltaBlocked: string;
  }>,
  fxPartnerUserId: string,
) => {
  const filtered = rows.filter((r) => r.fxPartnerUserId === fxPartnerUserId);
  const outstanding = filtered.reduce((a, r) => a + Number(r.unitsDeltaOutstanding), 0);
  const blocked = filtered.reduce((a, r) => a + Number(r.unitsDeltaBlocked), 0);
  return { outstanding, blocked, available: outstanding - blocked };
};

describe("15 — Blocked units are ledger-replayable (append-only source of truth)", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("block / double-block prevention / cancel / burn are all derivable from the ledger", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      openingUnitsOutstanding: "1500",
      openingPostBatchEconomicNav: "1500.00",
      cashAmount: "1500.00",
      userPositions: [
        { fxPartnerUserId: "u-X", unitsTotal: "1000" },
        { fxPartnerUserId: "u-Y", unitsTotal: "500" },
      ],
    });

    // After opening, replay says u-X available=1000, u-Y available=500.
    let rows = await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, product.id))
      .orderBy(asc(unitLedger.createdAt));
    expect(replay(rows, "u-X")).toEqual({ outstanding: 1000, blocked: 0, available: 1000 });
    expect(replay(rows, "u-Y")).toEqual({ outstanding: 500, blocked: 0, available: 500 });

    // Step 1 — u-X blocks 600 units (Thu 2025-01-02 → cotization Fri 2025-01-03).
    const evt1 = await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-1",
      fxPartnerUserId: "u-X",
      units: "600",
      receivedAtUtc: "2025-01-02T15:00:00Z",
    });
    rows = await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, product.id))
      .orderBy(asc(unitLedger.createdAt));
    expect(replay(rows, "u-X")).toEqual({ outstanding: 1000, blocked: 600, available: 400 });
    const blockRow = rows.find(
      (r) => r.relatedEntityId === evt1.id && r.movementType === "block",
    )!;
    expect(Number(blockRow.unitsDeltaOutstanding)).toBe(0);
    expect(Number(blockRow.unitsDeltaBlocked)).toBe(600);

    // Step 2 — u-X tries to block another 500 units (> 400 available) → REJECTED
    //          using only the ledger-derived available figure.
    await expect(
      registerEvent({
        productId: product.id,
        kind: "redemption",
        externalEventId: "red-1b",
        fxPartnerUserId: "u-X",
        units: "500",
        receivedAtUtc: "2025-01-02T16:00:00Z",
      }),
    ).rejects.toBeInstanceOf(InsufficientAvailableUnitsError);

    // Ledger unchanged after the rejection.
    rows = await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, product.id))
      .orderBy(asc(unitLedger.createdAt));
    expect(replay(rows, "u-X")).toEqual({ outstanding: 1000, blocked: 600, available: 400 });

    // Step 3 — u-Y blocks 200 then cancels before cotization → unblock row.
    const evt2 = await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "red-2",
      fxPartnerUserId: "u-Y",
      units: "200",
      receivedAtUtc: "2025-01-02T15:00:00Z",
    });
    const [rr2] = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.eventId, evt2.id))
      .limit(1);
    rows = await db.select().from(unitLedger).where(eq(unitLedger.productId, product.id));
    expect(replay(rows, "u-Y")).toEqual({ outstanding: 500, blocked: 200, available: 300 });

    await cancelRedemption({
      productId: product.id,
      redemptionRequestId: rr2!.id,
      businessDate: "2025-01-02",
    });
    rows = await db.select().from(unitLedger).where(eq(unitLedger.productId, product.id));
    expect(replay(rows, "u-Y")).toEqual({ outstanding: 500, blocked: 0, available: 500 });
    const unblockRow = rows.find(
      (r) => r.relatedEntityId === rr2!.id && r.movementType === "unblock",
    )!;
    expect(Number(unblockRow.unitsDeltaOutstanding)).toBe(0);
    expect(Number(unblockRow.unitsDeltaBlocked)).toBe(-200);

    const [rr2After] = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.id, rr2!.id))
      .limit(1);
    expect(rr2After!.status).toBe("cancelled");

    // Step 4 — Run Fri 2025-01-03 closing → u-X's 600-unit redemption burns
    //          from blocked: outstanding -600, blocked -600.
    const close = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-03",
    });
    expect(close.status).toBe("closed");
    expect(close.batchUnitsBurned).toBe("600.00000000");

    rows = await db
      .select()
      .from(unitLedger)
      .where(eq(unitLedger.productId, product.id))
      .orderBy(asc(unitLedger.createdAt));
    expect(replay(rows, "u-X")).toEqual({ outstanding: 400, blocked: 0, available: 400 });
    expect(replay(rows, "u-Y")).toEqual({ outstanding: 500, blocked: 0, available: 500 });
    const burnRow = rows.find(
      (r) => r.fxPartnerUserId === "u-X" && r.movementType === "redemption_burn",
    )!;
    expect(Number(burnRow.unitsDeltaOutstanding)).toBe(-600);
    expect(Number(burnRow.unitsDeltaBlocked)).toBe(-600);

    // Sanity: ledger-derived outstanding equals what the closing reports.
    const totalOutstanding = rows.reduce((a, r) => a + Number(r.unitsDeltaOutstanding), 0);
    expect(totalOutstanding).toBe(Number(close.unitsOutstandingAfterBatch));

    // Step 5 — Replay-only check: after stripping the snapshot updates, we
    // can reconstruct each user's full lifecycle purely from the unit_ledger
    // (every operation appears as a row).
    const movementsForX = rows
      .filter((r) => r.fxPartnerUserId === "u-X")
      .map((r) => r.movementType);
    expect(movementsForX).toEqual(["opening_balance", "block", "redemption_burn"]);

    const movementsForY = rows
      .filter((r) => r.fxPartnerUserId === "u-Y")
      .map((r) => r.movementType);
    expect(movementsForY).toEqual(["opening_balance", "block", "unblock"]);

    void and; // imported for symmetry with other tests
  });
});
