import { describe, it, expect, beforeAll } from "vitest";
import { db, pendingInvestmentAllocations, investmentRequests } from "@workspace/db";
import { eq, and, isNull } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import { setAssetPrice } from "../services/prices";
import { registerTrade } from "../services/trades";
import { runAndPersistClosing } from "../services/closing";

describe("08 — Pending investment exclusion released on cotization", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("intraday-deployed pending investment is excluded pre-batch and released post-batch", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "10000.00", // existing fund NAV only; the incoming 1000 arrives via registerEvent
    });

    // Register investment event on Thu 2025-01-02; cotization = Fri 2025-01-03.
    const evt = await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "pix-1",
      fxPartnerUserId: "user-new",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-02T12:00:00Z",
    });
    expect(evt.requestBusinessDate).toBe("2025-01-02");
    expect(evt.cotizationBusinessDate).toBe("2025-01-03");

    const [ir] = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.eventId, evt.id))
      .limit(1);
    expect(ir).toBeTruthy();

    // Deploy: buy 10 LFTS11 @ 100 on the request day, funded by pending investment.
    await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "buy",
      quantity: "10",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-02",
      fundedByPendingInvestmentId: ir!.id,
    });

    // After registerEvent: 1 open cash alloc.
    // After registerTrade: that cash alloc is released and replaced by 1 open asset alloc.
    // Total allocations for this investment = 2 (1 released cash + 1 open asset).
    const allocs = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        and(
          eq(pendingInvestmentAllocations.investmentRequestId, ir!.id),
          isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
        ),
      );
    expect(allocs).toHaveLength(1);
    expect(allocs[0]!.allocationType).toBe("asset");
    expect(allocs[0]!.amountBrlAtAllocation).toBe("1000.00");
    expect(allocs[0]!.releasedAtBusinessDate).toBeNull();

    // Set close prices for D0 (request day) AND D1 (cotization day).
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100" });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-03", closePrice: "100" });

    // Close 2025-01-02 (request day): the investment must NOT cotize here.
    const close0 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
    });
    expect(close0.status).toBe("closed");
    expect(close0.batchUnitsIssued).toBe("0.00000000");
    expect(close0.pendingInvestmentExclusionReleased).toBe("0.00");

    // Allocation is still open after D0 closing.
    const stillOpenD0 = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        and(
          eq(pendingInvestmentAllocations.investmentRequestId, ir!.id),
          isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
        ),
      );
    expect(stillOpenD0).toHaveLength(1);

    // Close 2025-01-03 (cotization day): now the investment cotizes and the
    // pending exclusion is released.
    const close1 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-03",
    });
    expect(close1.status).toBe("closed");
    expect(close1.preBatchEconomicNav).toBe("10000.00");
    expect(close1.officialCota).toBe("1.00000000");
    expect(close1.batchUnitsIssued).toBe("1000.00000000");
    expect(close1.pendingInvestmentExclusionReleased).toBe("1000.00");
    expect(close1.postBatchEconomicNav).toBe("11000.00");

    const stillOpenD1 = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        and(
          eq(pendingInvestmentAllocations.investmentRequestId, ir!.id),
          isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
        ),
      );
    expect(stillOpenD1).toHaveLength(0);
  });
});
