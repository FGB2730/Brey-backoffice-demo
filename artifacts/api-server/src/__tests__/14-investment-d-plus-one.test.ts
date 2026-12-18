import { describe, it, expect, beforeAll } from "vitest";
import { db, investmentRequests, unitLedger } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent } from "../services/events";
import { setAssetPrice } from "../services/prices";
import { runAndPersistClosing } from "../services/closing";

/**
 * Investment D0 → cotizes ONLY when closing cotization_business_date = D1.
 * Proves that an investment received on Monday is NOT cotized by closing
 * Monday; it is cotized when Tuesday's closing runs.
 */
describe("14 — Investment cotization is D+1, never D0", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("investment received on D0 only cotizes when closing D1", async () => {
    void setAssetPrice; // not needed: no assets in play

    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "10000.00",
    });

    // Investment received Mon 2025-01-06 at 14:00 BRT (17:00 UTC).
    // request = Mon 2025-01-06, cotization = Tue 2025-01-07.
    const evt = await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "pix-mon",
      fxPartnerUserId: "u-mon",
      brlAmount: "500.00",
      receivedAtUtc: "2025-01-06T17:00:00Z",
    });
    expect(evt.requestBusinessDate).toBe("2025-01-06");
    expect(evt.cotizationBusinessDate).toBe("2025-01-07");

    // Close D0 (Mon 2025-01-06): investment must NOT cotize.
    const closeD0 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-06",
    });
    expect(closeD0.status).toBe("closed");
    expect(closeD0.batchUnitsIssued).toBe("0.00000000");
    expect(closeD0.cotizedInvestments).toHaveLength(0);

    const [irAfterD0] = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.eventId, evt.id))
      .limit(1);
    expect(irAfterD0!.status).toBe("pending_cotization");

    // No issuance row exists yet in the ledger for u-mon.
    const issuanceBefore = await db
      .select()
      .from(unitLedger)
      .where(
        and(eq(unitLedger.productId, product.id), eq(unitLedger.fxPartnerUserId, "u-mon")),
      );
    expect(issuanceBefore).toHaveLength(0);

    // Close D1 (Tue 2025-01-07): investment cotizes here.
    const closeD1 = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-07",
    });
    expect(closeD1.status).toBe("closed");
    expect(closeD1.batchUnitsIssued).toBe("500.00000000");
    expect(closeD1.cotizedInvestments).toHaveLength(1);
    expect(closeD1.cotizedInvestments[0]!.fxPartnerUserId).toBe("u-mon");

    const [irAfterD1] = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.eventId, evt.id))
      .limit(1);
    expect(irAfterD1!.status).toBe("cotized");

    // Issuance row now exists, dated 2025-01-07.
    const issuanceAfter = await db
      .select()
      .from(unitLedger)
      .where(
        and(eq(unitLedger.productId, product.id), eq(unitLedger.fxPartnerUserId, "u-mon")),
      );
    expect(issuanceAfter).toHaveLength(1);
    expect(issuanceAfter[0]!.movementType).toBe("issuance");
    expect(issuanceAfter[0]!.businessDate).toBe("2025-01-07");
    expect(Number(issuanceAfter[0]!.unitsDeltaOutstanding)).toBe(500);
    expect(Number(issuanceAfter[0]!.unitsDeltaBlocked)).toBe(0);
  });
});
