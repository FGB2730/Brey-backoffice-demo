import { describe, it, expect, beforeAll } from "vitest";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import { setAssetPrice } from "../services/prices";
import { registerTrade } from "../services/trades";
import { runAndPersistClosing } from "../services/closing";
import { db, redemptionPayables, cotaHistory } from "@workspace/db";
import { eq } from "drizzle-orm";

describe("13 — End-to-end scenario: open → invest → deploy → close → redeem → close", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("walks an opening, an investment cotization, and a next-day redemption cotization", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      openingCota: "1.00000000",
      openingUnitsOutstanding: "10000",
      openingPostBatchEconomicNav: "10000.00",
      cashAmount: "10000.00",
      userPositions: [{ fxPartnerUserId: "u-A", unitsTotal: "10000" }],
    });

    // Day 2025-01-02: user-B invests 2000; system deploys it to LFTS11 @100 (20 units).
    const invEvt = await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-inv-1",
      fxPartnerUserId: "u-B",
      brlAmount: "2000.00",
      receivedAtUtc: "2025-01-02T12:00:00Z",
    });

    // Manually link investment_request id via DB query
    const [ir] = await db
      .select()
      .from((await import("@workspace/db")).investmentRequests)
      .where(eq((await import("@workspace/db")).investmentRequests.eventId, invEvt.id))
      .limit(1);

    // registerEvent already credited the bank account with R$2,000 (physical cash arrived).
    // No manual credit needed.

    await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "buy",
      quantity: "20",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-02",
      fundedByPendingInvestmentId: ir!.id,
    });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100" });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-03", closePrice: "100" });
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-06", closePrice: "100" });

    // Close 2025-01-02 (request day): investment must NOT cotize here.
    const close1 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
    });
    expect(close1.status).toBe("closed");
    expect(close1.officialCota).toBe("1.00000000");
    expect(close1.batchUnitsIssued).toBe("0.00000000");
    expect(close1.unitsOutstandingAfterBatch).toBe("10000.00000000");

    // Close 2025-01-03 (cotization day): investment cotizes, 2000 units issued.
    const close2 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-03",
    });
    expect(close2.status).toBe("closed");
    expect(close2.batchUnitsIssued).toBe("2000.00000000");
    expect(close2.unitsOutstandingAfterBatch).toBe("12000.00000000");

    // u-A redeems 1000 units on Fri 2025-01-03; cotization day = Mon 2025-01-06.
    await registerEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "evt-red-1",
      fxPartnerUserId: "u-A",
      units: "1000",
      receivedAtUtc: "2025-01-03T20:00:00Z",
    });

    // Close 2025-01-06: redemption cotizes, 1000 units burned.
    const close3 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-06",
    });
    expect(close3.status).toBe("closed");
    expect(close3.batchUnitsBurned).toBe("1000.00000000");
    expect(Number(close3.unitsOutstandingAfterBatch)).toBe(11000);

    const payables = await db.select().from(redemptionPayables).where(eq(redemptionPayables.productId, product.id));
    expect(payables).toHaveLength(1);
    expect(payables[0]!.status).toBe("open");

    const history = await db.select().from(cotaHistory).where(eq(cotaHistory.productId, product.id));
    expect(history).toHaveLength(3);
  });
});
