import { D, Decimal } from "./decimal";

/**
 * Official cota for business date D.
 *
 * cota_D = pre_batch_economic_nav_D / units_outstanding_before_batch_D
 *
 * Rounded to 8 decimal places using HALF_EVEN.
 *
 * Special case — fund inception (units = 0, NAV = 0): the cota carries forward
 * from the previous official cota (opening balance or prior closing). This
 * covers the first closing(s) before any aporte has cotized. The fallback cota
 * is only used when units = 0; it is never used when units > 0.
 */
export const computeOfficialCota = (
  preBatchEconomicNav: Decimal,
  unitsOutstandingBeforeBatch: string,
  previousOfficialCota?: string,
): Decimal => {
  const units = D(unitsOutstandingBeforeBatch);
  if (units.isZero()) {
    if (previousOfficialCota && Number(previousOfficialCota) > 0) {
      return D(previousOfficialCota);
    }
    throw new Error("Cannot compute cota with zero units outstanding and no previousOfficialCota fallback");
  }
  return preBatchEconomicNav.div(units);
};
