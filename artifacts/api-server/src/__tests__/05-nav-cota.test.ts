import { describe, it, expect } from "vitest";
import { runClosing, ENGINE_VERSION, type ClosingInput } from "@workspace/calc";

const baseInput = (over: Partial<ClosingInput> = {}): ClosingInput => ({
  engineVersion: ENGINE_VERSION,
  productId: "p1",
  businessDate: "2025-01-02",
  product: { id: "p1", feeRateAnnual: "0", feeBasisDays: 252 }, // no fee to keep numbers clean
  previousPostBatchEconomicNav: "10000.00",
  previousOfficialCota: "1.00",
  unitsOutstandingBeforeBatch: "10000",
  cashByAccount: [{ accountName: "Main", amount: "10000.00" }],
  assetPositions: [],
  pendingAllocations: [],
  existingFeePayable: "0",
  existingCostsPayable: "0",
  existingTaxesPayable: "0",
  existingRedemptionsPayable: "0",
  investmentsToCotize: [],
  redemptionsToCotize: [],
  ...over,
});

describe("05 — Pre-batch NAV & official cota formula", () => {
  it("pre_batch_nav = physical - pending_exclusion - liabilities", () => {
    const { output } = runClosing(
      baseInput({
        cashByAccount: [{ accountName: "Main", amount: "12000.00" }],
        assetPositions: [{ ticker: "LFTS11", quantity: "10", closePriceD: "100.00" }],
        existingRedemptionsPayable: "500.00",
      }),
    );
    // physical = 12000 + 10*100 = 13000; pending = 0; liabilities = 500
    expect(output.preBatchEconomicNav).toBe("12500.00");
  });

  it("cota_D = pre_batch_nav / units_outstanding_before_batch (8 decimal places, HALF_EVEN)", () => {
    const { output } = runClosing(
      baseInput({
        cashByAccount: [{ accountName: "Main", amount: "10500.00" }],
        unitsOutstandingBeforeBatch: "10000",
      }),
    );
    expect(output.preBatchEconomicNav).toBe("10500.00");
    expect(output.officialCota).toBe("1.05000000");
  });

  it("pending exclusion (MTM-based for assets) keeps cota stable when LFTS11 moves", () => {
    // Without pending: 11050 / 10000 = 1.10500000
    const without = runClosing(
      baseInput({
        cashByAccount: [{ accountName: "Main", amount: "10000.00" }],
        assetPositions: [{ ticker: "LFTS11", quantity: "10", closePriceD: "105.00" }],
      }),
    );
    expect(without.output.officialCota).toBe("1.10500000");

    // With MTM pending exclusion for those 10 LFTS11 funded by pending investment of 1000 BRL
    const withPending = runClosing(
      baseInput({
        cashByAccount: [{ accountName: "Main", amount: "10000.00" }],
        assetPositions: [{ ticker: "LFTS11", quantity: "10", closePriceD: "105.00" }],
        pendingAllocations: [
          {
            investmentRequestId: "inv-1",
            allocationType: "asset",
            amountBrlAtAllocation: "1000.00",
            assetTicker: "LFTS11",
            assetQuantity: "10",
          },
        ],
      }),
    );
    // physical = 11050; pending MTM = 10*105 = 1050; nav = 10000; cota = 1.00000000
    expect(withPending.output.preBatchEconomicNav).toBe("10000.00");
    expect(withPending.output.officialCota).toBe("1.00000000");
  });
});
