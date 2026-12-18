import { D, Decimal } from "./decimal";

/**
 * Daily management-fee provision.
 *
 * Base = previous day's post-batch economic NAV (locks the fee even when
 * intraday flows happen). dailyRate = (1 + annual)^(1/basisDays) - 1.
 *
 * We use the geometric daily rate so compounding over `basisDays` reproduces
 * the annual rate exactly (HALF_EVEN at boundary).
 */
export const computeDailyFeeRate = (annualRate: string, basisDays: number): Decimal => {
  const annual = D(annualRate);
  return D(1).plus(annual).pow(D(1).div(basisDays)).minus(1);
};

export const computeFeeProvision = (params: {
  previousPostBatchEconomicNav: string;
  feeRateAnnual: string;
  feeBasisDays: number;
}): { dailyRate: Decimal; provisionAmount: Decimal } => {
  const dailyRate = computeDailyFeeRate(params.feeRateAnnual, params.feeBasisDays);
  const provisionAmount = D(params.previousPostBatchEconomicNav).times(dailyRate);
  return { dailyRate, provisionAmount };
};
