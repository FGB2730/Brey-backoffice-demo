import { D, Decimal, sumD, ZERO } from "./decimal";
import type {
  CotizedInvestment,
  CotizedRedemption,
  InvestmentToCotize,
  PendingAllocationInput,
  RedemptionToCotize,
} from "./types";

export type BatchResult = {
  cotizedInvestments: CotizedInvestment[];
  cotizedRedemptions: CotizedRedemption[];
  batchInvestmentAmount: Decimal;
  batchUnitsIssued: Decimal;
  batchRedemptionAmount: Decimal;
  batchUnitsBurned: Decimal;
  redemptionsPayableCreated: Decimal;
  pendingInvestmentExclusionReleased: Decimal;
  postBatchEconomicNav: Decimal;
  unitsOutstandingAfterBatch: Decimal;
};

/**
 * Apply the cotization batch given the official cota of the day.
 *
 * - Investments: units_issued = brl_amount / cota_D (8dp HALF_EVEN at boundary).
 * - Redemptions: brl_amount_due = units_blocked * cota_D, creates a payable.
 * - Pending exclusions for cotized investments are released (NAV adds back the
 *   exclusion amount that was deducted pre-batch).
 *
 * NAV math:
 *   post_batch_nav = pre_batch_nav + released_exclusions - redemptions_payable_created
 *
 * The investment BRL cash is already in physical_cash at pre-batch time but was
 * netted out via the pending exclusion; releasing the exclusion brings it back
 * into NAV. The new investor receives `units_issued` at `cota_D`.
 */
export const applyBatch = (params: {
  preBatchEconomicNav: Decimal;
  unitsOutstandingBeforeBatch: string;
  officialCota: Decimal;
  investmentsToCotize: InvestmentToCotize[];
  redemptionsToCotize: RedemptionToCotize[];
  pendingAllocations: PendingAllocationInput[];
  pendingExclusionByInvestment: Map<string, Decimal>; // investmentRequestId -> total excluded
}): BatchResult => {
  const cota = params.officialCota;

  // Investments
  const cotizedInvestments: CotizedInvestment[] = params.investmentsToCotize.map((i) => {
    const brl = D(i.brlAmount);
    const unitsIssued = brl.div(cota);
    const released = params.pendingExclusionByInvestment.get(i.id) ?? ZERO;
    return {
      id: i.id,
      fxPartnerUserId: i.fxPartnerUserId,
      brlAmount: brl.toFixed(2),
      cotaUsed: cota.toDecimalPlaces(8).toFixed(8),
      unitsIssued: unitsIssued.toDecimalPlaces(8).toFixed(8),
      pendingExclusionReleased: released.toFixed(2),
    };
  });

  // Redemptions
  const cotizedRedemptions: CotizedRedemption[] = params.redemptionsToCotize.map((r) => {
    const units = D(r.unitsBlocked);
    const brlDue = units.times(cota);
    return {
      id: r.id,
      fxPartnerUserId: r.fxPartnerUserId,
      unitsBurned: units.toDecimalPlaces(8).toFixed(8),
      cotaUsed: cota.toDecimalPlaces(8).toFixed(8),
      brlAmountDue: brlDue.toDecimalPlaces(2).toFixed(2),
    };
  });

  const batchInvestmentAmount = sumD(cotizedInvestments.map((c) => c.brlAmount));
  const batchUnitsIssued = sumD(cotizedInvestments.map((c) => c.unitsIssued));
  const batchRedemptionAmount = sumD(cotizedRedemptions.map((c) => c.brlAmountDue));
  const batchUnitsBurned = sumD(cotizedRedemptions.map((c) => c.unitsBurned));
  const redemptionsPayableCreated = batchRedemptionAmount;
  const pendingInvestmentExclusionReleased = sumD(
    cotizedInvestments.map((c) => c.pendingExclusionReleased),
  );

  const postBatchEconomicNav = params.preBatchEconomicNav
    .plus(pendingInvestmentExclusionReleased)
    .minus(redemptionsPayableCreated);

  const unitsOutstandingAfterBatch = D(params.unitsOutstandingBeforeBatch)
    .plus(batchUnitsIssued)
    .minus(batchUnitsBurned);

  return {
    cotizedInvestments,
    cotizedRedemptions,
    batchInvestmentAmount,
    batchUnitsIssued,
    batchRedemptionAmount,
    batchUnitsBurned,
    redemptionsPayableCreated,
    pendingInvestmentExclusionReleased,
    postBatchEconomicNav,
    unitsOutstandingAfterBatch,
  };
};
