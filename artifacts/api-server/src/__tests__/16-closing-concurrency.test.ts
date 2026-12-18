import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { db, navSnapshots, calculationRuns, dailyClosings } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import { runAndPersistClosing } from "../services/closing";

describe("16 — Closing concurrency lock (single-writer guarantee)", () => {
  beforeAll(async () => {
    await seedCalendar("2024-12-30", "2025-01-31");
  });
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-30", "2025-01-31");
  });

  it("parallel runAndPersistClosing on same (product, date) serialize and produce exactly one snapshot", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });

    // Investment received Mon 2025-01-06 → cotizes Tue 2025-01-07.
    await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-conc-1",
      fxPartnerUserId: "u-1",
      brlAmount: "100.00",
      receivedAtUtc: "2025-01-06T17:00:00Z",
    });

    // Close 2025-01-06 first so previous post-batch NAV exists.
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });

    // Fire N parallel closings for 2025-01-07. The advisory lock must
    // serialize them. Exactly one should produce a fresh closing; the rest
    // should observe the closing already exists and return idempotently.
    const N = 5;
    const results = await Promise.all(
      Array.from({ length: N }, () =>
        runAndPersistClosing({ productId: product.id, businessDate: "2025-01-07" }),
      ),
    );

    const closed = results.filter((r) => r.status === "closed");
    const alreadyClosed = results.filter((r) => r.status === "already_closed");
    expect(closed.length).toBe(1);
    expect(alreadyClosed.length).toBe(N - 1);

    // Exactly one nav_snapshot row for that date.
    const snaps = await db
      .select()
      .from(navSnapshots)
      .where(
        and(
          eq(navSnapshots.productId, product.id),
          eq(navSnapshots.businessDate, "2025-01-07"),
        ),
      );
    expect(snaps.length).toBe(1);
    // Exactly one units batch — investment was cotized only once.
    expect(Number(snaps[0]!.batchUnitsIssued)).toBeCloseTo(100, 8);

    // Exactly one daily_closings row in 'closed' state.
    const dcs = await db
      .select()
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.productId, product.id),
          eq(dailyClosings.businessDate, "2025-01-07"),
        ),
      );
    expect(dcs.length).toBe(1);
    expect(dcs[0]!.status).toBe("closed");

    // Exactly one calculation_run of kind='closing' for that date.
    const runs = await db
      .select()
      .from(calculationRuns)
      .where(
        and(
          eq(calculationRuns.productId, product.id),
          eq(calculationRuns.businessDate, "2025-01-07"),
          eq(calculationRuns.kind, "closing"),
        ),
      );
    expect(runs.length).toBe(1);
  });

  it("event registered concurrently with a closing on the same target date does not split between two closings", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });

    // Register an investment received Mon 2025-01-06 17:00 UTC (cotizes
    // 2025-01-07) and run two parallel closings of 2025-01-07. The event
    // and closings serialize on the same (product, 2025-01-07) lock, so
    // the investment is cotized in exactly one closing.
    const eventP = registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-conc-2",
      fxPartnerUserId: "u-1",
      brlAmount: "200.00",
      receivedAtUtc: "2025-01-06T17:00:00Z",
    });
    const closingsP = Promise.all([
      runAndPersistClosing({ productId: product.id, businessDate: "2025-01-07" }),
      runAndPersistClosing({ productId: product.id, businessDate: "2025-01-07" }),
    ]);
    await Promise.all([eventP, closingsP]);

    const snaps = await db
      .select()
      .from(navSnapshots)
      .where(
        and(
          eq(navSnapshots.productId, product.id),
          eq(navSnapshots.businessDate, "2025-01-07"),
        ),
      );
    expect(snaps.length).toBe(1);
    // Either the event landed before the closing (batch=200) or after
    // (batch=0). Both outcomes are correct serializations; the invariant
    // we care about is that the batch is never partially counted nor
    // double-counted.
    const batch = Number(snaps[0]!.batchUnitsIssued);
    expect([0, 200]).toContain(batch);
  });
});
