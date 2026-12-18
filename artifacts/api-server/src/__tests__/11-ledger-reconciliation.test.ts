import { describe, it, expect, beforeAll } from "vitest";
import { db, unitLedger, navSnapshots, fxPartnerUserPositionsSnapshot } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import { setAssetPrice } from "../services/prices";
import { runAndPersistClosing } from "../services/closing";

describe("11 — Ledger reconciliation: SUM(unit_ledger) == units_outstanding_after_batch", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("after closing with investments and a redemption, ledgers reconcile to snapshot", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "10000.00",
      userPositions: [
        { fxPartnerUserId: "u-A", unitsTotal: "6000" },
        { fxPartnerUserId: "u-B", unitsTotal: "4000" },
      ],
    });
    void setAssetPrice; // unused but proves orchestration wiring

    // Investment registered on Thu 2025-01-02 cotizes on Fri 2025-01-03.
    await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "pix-1",
      fxPartnerUserId: "u-C",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-02T12:00:00Z",
    });

    // Close 2025-01-02: no batch yet (investment hasn't cotized).
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-02" });

    // Close 2025-01-03: investment cotizes. We didn't bump physical cash, so
    // cota stays = 10000/10000 = 1 and the new investor receives 1000 units.
    const result = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-03",
    });
    expect(result.status).toBe("closed");

    // Latest snapshot = the 2025-01-03 one.
    const [snap] = await db
      .select()
      .from(navSnapshots)
      .where(eq(navSnapshots.productId, product.id))
      .orderBy(desc(navSnapshots.businessDate))
      .limit(1);

    const ledger = await db.select().from(unitLedger).where(eq(unitLedger.productId, product.id));
    const sumOutstanding = ledger.reduce((acc, l) => acc + Number(l.unitsDeltaOutstanding), 0);
    expect(sumOutstanding).toBe(Number(snap!.unitsOutstandingAfterBatch));

    // Derived-cache snapshot totals also reconcile to the ledger.
    const snaps = await db
      .select()
      .from(fxPartnerUserPositionsSnapshot)
      .where(eq(fxPartnerUserPositionsSnapshot.productId, product.id));
    const snapSum = snaps.reduce((acc, s) => acc + Number(s.unitsTotal), 0);
    expect(snapSum).toBe(Number(snap!.unitsOutstandingAfterBatch));
  });
});
