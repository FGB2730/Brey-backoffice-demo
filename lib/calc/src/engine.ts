import { D, Decimal, ZERO } from "./decimal";
import { computeFeeProvision } from "./fee";
import { computePreBatchNav } from "./nav";
import { computeOfficialCota } from "./cota";
import { applyBatch } from "./batch";
import { collectBlockingValidations } from "./validators";
import { hashObject } from "./hash";
import type { ClosingInput, ClosingOutput } from "./types";

export const ENGINE_VERSION = "v1.0.0";

export type EngineRunResult = {
  output: ClosingOutput;
  inputHash: string;
  outputHash: string;
};

/**
 * Pure closing-engine entrypoint. Given a fully-loaded ClosingInput, returns
 * the deterministic ClosingOutput plus input/output content hashes.
 *
 * If any blocking validations are present, the engine returns an output with
 * status fields zeroed but `blockingValidations` populated; the orchestrator
 * is responsible for refusing to persist the closing in that case.
 */
export const runClosing = (input: ClosingInput): EngineRunResult => {
  const blocking = collectBlockingValidations(input);
  const warnings: string[] = [];
  const inputHash = hashObject(input);

  // Fee provision is computed even when blocked, for visibility.
  const { provisionAmount: feeProvisionToday } = computeFeeProvision({
    previousPostBatchEconomicNav: input.previousPostBatchEconomicNav,
    feeRateAnnual: input.product.feeRateAnnual,
    feeBasisDays: input.product.feeBasisDays,
  });

  if (blocking.length > 0) {
    const output: ClosingOutput = {
      engineVersion: input.engineVersion,
      productId: input.productId,
      businessDate: input.businessDate,
      preBatchEconomicNav: "0.00",
      unitsOutstandingBeforeBatch: D(input.unitsOutstandingBeforeBatch).toFixed(8),
      officialCota: "0.00000000",
      postBatchEconomicNav: "0.00",
      unitsOutstandingAfterBatch: D(input.unitsOutstandingBeforeBatch).toFixed(8),
      feeProvisionToday: feeProvisionToday.toFixed(2),
      batchInvestmentAmount: "0.00",
      batchUnitsIssued: "0.00000000",
      batchRedemptionAmount: "0.00",
      batchUnitsBurned: "0.00000000",
      redemptionsPayableCreated: "0.00",
      pendingInvestmentExclusionReleased: "0.00",
      reconciliation: [],
      cotizedInvestments: [],
      cotizedRedemptions: [],
      warnings,
      blockingValidations: blocking,
    };
    return { output, inputHash, outputHash: hashObject(output) };
  }

  const nav = computePreBatchNav({
    cashByAccount: input.cashByAccount,
    assetPositions: input.assetPositions,
    pendingAllocations: input.pendingAllocations,
    existingFeePayable: input.existingFeePayable,
    existingCostsPayable: input.existingCostsPayable,
    existingTaxesPayable: input.existingTaxesPayable,
    existingRedemptionsPayable: input.existingRedemptionsPayable,
    feeProvisionToday,
  });

  const officialCotaRaw = computeOfficialCota(nav.preBatchEconomicNav, input.unitsOutstandingBeforeBatch, input.previousOfficialCota);
  // Use the rounded official cota (8dp HALF_EVEN) as the contractual value for
  // batch math (units issued, redemption BRL due). The same value is what we
  // publish on the cota history and on every receipt to the investor.
  const officialCota = D(officialCotaRaw.toDecimalPlaces(8).toFixed(8));

  // Pre-compute pending exclusion per investment id for release at batch time.
  const exclusionByInvestment = new Map<string, Decimal>();
  for (const { allocation, amount } of nav.perAllocation) {
    const cur = exclusionByInvestment.get(allocation.investmentRequestId) ?? ZERO;
    exclusionByInvestment.set(allocation.investmentRequestId, cur.plus(amount));
  }

  const batch = applyBatch({
    preBatchEconomicNav: nav.preBatchEconomicNav,
    unitsOutstandingBeforeBatch: input.unitsOutstandingBeforeBatch,
    officialCota,
    investmentsToCotize: input.investmentsToCotize,
    redemptionsToCotize: input.redemptionsToCotize,
    pendingAllocations: input.pendingAllocations,
    pendingExclusionByInvestment: exclusionByInvestment,
  });

  const output: ClosingOutput = {
    engineVersion: input.engineVersion,
    productId: input.productId,
    businessDate: input.businessDate,
    preBatchEconomicNav: nav.preBatchEconomicNav.toFixed(2),
    unitsOutstandingBeforeBatch: D(input.unitsOutstandingBeforeBatch).toFixed(8),
    officialCota: officialCota.toDecimalPlaces(8).toFixed(8),
    postBatchEconomicNav: batch.postBatchEconomicNav.toFixed(2),
    unitsOutstandingAfterBatch: batch.unitsOutstandingAfterBatch.toFixed(8),
    feeProvisionToday: feeProvisionToday.toFixed(2),
    batchInvestmentAmount: batch.batchInvestmentAmount.toFixed(2),
    batchUnitsIssued: batch.batchUnitsIssued.toFixed(8),
    batchRedemptionAmount: batch.batchRedemptionAmount.toFixed(2),
    batchUnitsBurned: batch.batchUnitsBurned.toFixed(8),
    redemptionsPayableCreated: batch.redemptionsPayableCreated.toFixed(2),
    pendingInvestmentExclusionReleased: batch.pendingInvestmentExclusionReleased.toFixed(2),
    reconciliation: nav.reconciliation,
    cotizedInvestments: batch.cotizedInvestments,
    cotizedRedemptions: batch.cotizedRedemptions,
    warnings,
    blockingValidations: [],
  };

  return { output, inputHash, outputHash: hashObject(output) };
};
