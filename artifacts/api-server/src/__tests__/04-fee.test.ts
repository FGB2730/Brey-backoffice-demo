import { describe, it, expect } from "vitest";
import { computeFeeProvision, D } from "@workspace/calc";

describe("04 — Fee provision uses previous-day post-batch NAV", () => {
  it("daily rate compounds to annual rate over basis days", () => {
    const { dailyRate, provisionAmount } = computeFeeProvision({
      previousPostBatchEconomicNav: "10000.00",
      feeRateAnnual: "0.02",
      feeBasisDays: 252,
    });
    // (1 + dailyRate)^252 ≈ 1.02
    const compounded = D(1).plus(dailyRate).pow(252);
    expect(compounded.toFixed(8)).toBe("1.02000000");

    // provisionAmount = 10000 * dailyRate
    expect(provisionAmount.toFixed(8)).toBe(D("10000").times(dailyRate).toFixed(8));
  });

  it("base is the previous-day post-batch NAV, not today's intraday NAV", () => {
    const base1 = computeFeeProvision({
      previousPostBatchEconomicNav: "10000.00",
      feeRateAnnual: "0.02",
      feeBasisDays: 252,
    });
    const base2 = computeFeeProvision({
      previousPostBatchEconomicNav: "20000.00",
      feeRateAnnual: "0.02",
      feeBasisDays: 252,
    });
    // base2 must be exactly 2x base1 (linear in base)
    expect(base2.provisionAmount.div(base1.provisionAmount).toFixed(8)).toBe("2.00000000");
  });
});
