import type { ClosingInput, ValidationFinding } from "./types";

/**
 * Hard validations that BLOCK closing. These are non-overridable in Phase 1.
 */
export const collectBlockingValidations = (input: ClosingInput): ValidationFinding[] => {
  const findings: ValidationFinding[] = [];

  // 1. Every asset position must have a close price on the closing date.
  for (const p of input.assetPositions) {
    if (p.closePriceD === null || p.closePriceD === undefined) {
      findings.push({
        code: "missing_close_price",
        message: `Missing close price for ${p.ticker} on ${input.businessDate}`,
      });
    }
  }

  // 2. Units outstanding must be >= 0. Zero is allowed only at fund inception
  // (first closing before any aporte cotizes) when a valid previousOfficialCota
  // is provided — the engine carries that cota forward. Negative units is always
  // an error.
  if (Number(input.unitsOutstandingBeforeBatch) < 0) {
    findings.push({
      code: "units_outstanding_negative",
      message: "Units outstanding before batch cannot be negative",
    });
  }
  if (Number(input.unitsOutstandingBeforeBatch) === 0 && !(Number(input.previousOfficialCota) > 0)) {
    findings.push({
      code: "units_outstanding_zero_no_fallback_cota",
      message: "Units outstanding is zero but no valid previousOfficialCota was provided — cannot determine cota",
    });
  }

  // 3. Previous post-batch NAV required (used as fee base).
  if (input.previousPostBatchEconomicNav === "" || input.previousPostBatchEconomicNav === undefined) {
    findings.push({
      code: "missing_previous_post_batch_nav",
      message: "Previous-day post-batch NAV is required to compute today's fee",
    });
  }

  // 4. Pending-asset allocations must reference an asset position with a price.
  const positionTickers = new Set(input.assetPositions.map((p) => p.ticker));
  for (const a of input.pendingAllocations) {
    if (a.allocationType === "asset") {
      if (!a.assetTicker || !positionTickers.has(a.assetTicker)) {
        findings.push({
          code: "pending_alloc_unknown_asset",
          message: `Pending allocation ${a.investmentRequestId} references unknown asset ${a.assetTicker}`,
        });
      }
    }
  }

  return findings;
};
