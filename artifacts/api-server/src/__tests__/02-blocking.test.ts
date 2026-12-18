import { describe, it, expect, beforeAll } from "vitest";
import { runClosing, ENGINE_VERSION, type ClosingInput } from "@workspace/calc";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { setAssetPrice } from "../services/prices";
import { registerTrade } from "../services/trades";
import { runAndPersistClosing, loadClosingInput } from "../services/closing";

describe("02 — Blocking validations", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("engine returns blocking validation when an asset position has no close price", () => {
    const input: ClosingInput = {
      engineVersion: ENGINE_VERSION,
      productId: "p1",
      businessDate: "2025-01-02",
      product: { id: "p1", feeRateAnnual: "0.02", feeBasisDays: 252 },
      previousPostBatchEconomicNav: "10000.00",
      previousOfficialCota: "1.00",
      unitsOutstandingBeforeBatch: "10000",
      cashByAccount: [{ accountName: "Main", amount: "1000.00" }],
      assetPositions: [{ ticker: "LFTS11", quantity: "100", closePriceD: null }],
      pendingAllocations: [],
      existingFeePayable: "0",
      existingCostsPayable: "0",
      existingTaxesPayable: "0",
      existingRedemptionsPayable: "0",
      investmentsToCotize: [],
      redemptionsToCotize: [],
    };
    const { output } = runClosing(input);
    expect(output.blockingValidations.length).toBeGreaterThan(0);
    expect(output.blockingValidations[0]?.code).toBe("missing_close_price");
  });

  it("orchestrator refuses to persist closing when blocked, but records the calculation_run", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "11000.00",
    });
    // Register a buy trade to create an asset position with no close price
    await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "buy",
      quantity: "10",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-02",
    });
    // Do NOT set price for 2025-01-02.
    const input = await loadClosingInput({ productId: product.id, businessDate: "2025-01-02" });
    expect(input.assetPositions.find((p) => p.ticker === "LFTS11")?.closePriceD).toBeNull();

    const result = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
    });
    expect(result.status).toBe("blocked");
    expect(result.persisted).toBe(false);
    expect(result.blockingValidations.map((v) => v.code)).toContain("missing_close_price");

    // Add the price and re-run — should now succeed
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100" });
    const ok = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
    });
    expect(ok.status).toBe("closed");
    expect(ok.persisted).toBe(true);
  });
});
