import { describe, it, expect } from "vitest";
import { runClosing, ENGINE_VERSION, type ClosingInput } from "@workspace/calc";

describe("06 — Batch investment: units = brl/cota at the day's official cota", () => {
  it("issues units exactly at cota_D and moves NAV/units consistently", () => {
    const input: ClosingInput = {
      engineVersion: ENGINE_VERSION,
      productId: "p1",
      businessDate: "2025-01-02",
      product: { id: "p1", feeRateAnnual: "0", feeBasisDays: 252 },
      previousPostBatchEconomicNav: "10000.00",
      previousOfficialCota: "1.00",
      unitsOutstandingBeforeBatch: "10000",
      cashByAccount: [
        { accountName: "Main", amount: "10500.00" }, // includes 500 from pending PIX
      ],
      assetPositions: [],
      pendingAllocations: [
        {
          investmentRequestId: "inv-1",
          allocationType: "cash",
          amountBrlAtAllocation: "500.00",
        },
      ],
      existingFeePayable: "0",
      existingCostsPayable: "0",
      existingTaxesPayable: "0",
      existingRedemptionsPayable: "0",
      investmentsToCotize: [
        { id: "inv-1", brlAmount: "500.00", fxPartnerUserId: "user-new" },
      ],
      redemptionsToCotize: [],
    };
    const { output } = runClosing(input);

    // pre-batch nav: physical 10500 - pending 500 = 10000. cota = 1.
    expect(output.preBatchEconomicNav).toBe("10000.00");
    expect(output.officialCota).toBe("1.00000000");

    // Units issued: 500 / 1 = 500
    expect(output.batchUnitsIssued).toBe("500.00000000");
    expect(output.cotizedInvestments[0]?.unitsIssued).toBe("500.00000000");
    expect(output.cotizedInvestments[0]?.pendingExclusionReleased).toBe("500.00");

    // post-batch nav: pre + released exclusion - 0 = 10500
    expect(output.postBatchEconomicNav).toBe("10500.00");
    expect(output.unitsOutstandingAfterBatch).toBe("10500.00000000");
    expect(output.pendingInvestmentExclusionReleased).toBe("500.00");
  });
});
