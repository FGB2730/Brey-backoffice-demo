import { describe, it, expect } from "vitest";
import { runClosing, ENGINE_VERSION, type ClosingInput } from "@workspace/calc";

describe("07 — Batch redemption: burns units & creates payable at cota_D", () => {
  it("creates a redemption payable = units_blocked * cota_D and burns the units", () => {
    const input: ClosingInput = {
      engineVersion: ENGINE_VERSION,
      productId: "p1",
      businessDate: "2025-01-03",
      product: { id: "p1", feeRateAnnual: "0", feeBasisDays: 252 },
      previousPostBatchEconomicNav: "10000.00",
      previousOfficialCota: "1.00",
      unitsOutstandingBeforeBatch: "10000",
      cashByAccount: [{ accountName: "Main", amount: "11000.00" }],
      assetPositions: [],
      pendingAllocations: [],
      existingFeePayable: "0",
      existingCostsPayable: "0",
      existingTaxesPayable: "0",
      existingRedemptionsPayable: "0",
      investmentsToCotize: [],
      redemptionsToCotize: [
        { id: "red-1", unitsBlocked: "1000", fxPartnerUserId: "user-A" },
      ],
    };
    const { output } = runClosing(input);

    // pre-batch: 11000 / 10000 = 1.10000000
    expect(output.preBatchEconomicNav).toBe("11000.00");
    expect(output.officialCota).toBe("1.10000000");

    // brl due: 1000 * 1.1 = 1100
    expect(output.cotizedRedemptions[0]?.brlAmountDue).toBe("1100.00");
    expect(output.batchUnitsBurned).toBe("1000.00000000");
    expect(output.redemptionsPayableCreated).toBe("1100.00");

    // post-batch nav: 11000 - 1100 = 9900; units after = 9000
    expect(output.postBatchEconomicNav).toBe("9900.00");
    expect(output.unitsOutstandingAfterBatch).toBe("9000.00000000");
  });
});
