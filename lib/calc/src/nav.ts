import { D, Decimal, sumD, ZERO } from "./decimal";
import type {
  AssetPositionInput,
  CashAccountInput,
  PendingAllocationInput,
  ReconciliationLine,
} from "./types";

export type PhysicalPortfolio = {
  cashTotal: Decimal;
  assetMtmTotal: Decimal;
  total: Decimal;
};

export const computePhysicalPortfolio = (
  cashByAccount: CashAccountInput[],
  assetPositions: AssetPositionInput[],
): PhysicalPortfolio => {
  const cashTotal = sumD(cashByAccount.map((c) => c.amount));
  const assetMtmTotal = assetPositions.reduce<Decimal>((acc, p) => {
    if (p.closePriceD === null) return acc; // validator will block
    return acc.plus(D(p.quantity).times(D(p.closePriceD)));
  }, ZERO);
  return { cashTotal, assetMtmTotal, total: cashTotal.plus(assetMtmTotal) };
};

/**
 * Pending-investment exclusion at end-of-day D.
 * For cash allocations: exclude the original BRL amount.
 * For asset allocations: exclude MTM = assetQuantity * closePriceD (so any
 * intraday price movement on the deployed asset stays with the pending
 * investment and does not distort the existing cota).
 */
export const computePendingExclusion = (
  allocations: PendingAllocationInput[],
  assetPositions: AssetPositionInput[],
): { perAllocation: Array<{ allocation: PendingAllocationInput; amount: Decimal }>; total: Decimal } => {
  const priceByTicker = new Map<string, string | null>();
  for (const p of assetPositions) priceByTicker.set(p.ticker, p.closePriceD);
  const perAllocation = allocations.map((a) => {
    if (a.allocationType === "cash") {
      return { allocation: a, amount: D(a.amountBrlAtAllocation) };
    }
    if (!a.assetTicker || !a.assetQuantity) {
      throw new Error(
        `Asset-type pending allocation ${a.investmentRequestId} missing assetTicker/assetQuantity`,
      );
    }
    const px = priceByTicker.get(a.assetTicker);
    if (px === undefined || px === null) {
      throw new Error(
        `Asset-type pending allocation ${a.investmentRequestId} requires price for ${a.assetTicker} on closing date`,
      );
    }
    return { allocation: a, amount: D(a.assetQuantity).times(D(px)) };
  });
  const total = perAllocation.reduce<Decimal>((acc, x) => acc.plus(x.amount), ZERO);
  return { perAllocation, total };
};

export type NavDecomposition = {
  physical: PhysicalPortfolio;
  pendingExclusionTotal: Decimal;
  perAllocation: Array<{ allocation: PendingAllocationInput; amount: Decimal }>;
  liabilities: {
    existingFeePayable: Decimal;
    existingCostsPayable: Decimal;
    existingTaxesPayable: Decimal;
    existingRedemptionsPayable: Decimal;
    feeProvisionToday: Decimal;
    total: Decimal;
  };
  preBatchEconomicNav: Decimal;
  reconciliation: ReconciliationLine[];
};

export const computePreBatchNav = (params: {
  cashByAccount: CashAccountInput[];
  assetPositions: AssetPositionInput[];
  pendingAllocations: PendingAllocationInput[];
  existingFeePayable: string;
  existingCostsPayable: string;
  existingTaxesPayable: string;
  existingRedemptionsPayable: string;
  feeProvisionToday: Decimal;
}): NavDecomposition => {
  const physical = computePhysicalPortfolio(params.cashByAccount, params.assetPositions);
  const { perAllocation, total: pendingExclusionTotal } = computePendingExclusion(
    params.pendingAllocations,
    params.assetPositions,
  );

  const liabilities = {
    existingFeePayable: D(params.existingFeePayable),
    existingCostsPayable: D(params.existingCostsPayable),
    existingTaxesPayable: D(params.existingTaxesPayable),
    existingRedemptionsPayable: D(params.existingRedemptionsPayable),
    feeProvisionToday: params.feeProvisionToday,
    total: ZERO,
  };
  liabilities.total = sumD([
    liabilities.existingFeePayable,
    liabilities.existingCostsPayable,
    liabilities.existingTaxesPayable,
    liabilities.existingRedemptionsPayable,
    liabilities.feeProvisionToday,
  ]);

  const preBatchEconomicNav = physical.total
    .minus(pendingExclusionTotal)
    .minus(liabilities.total);

  const reconciliation: ReconciliationLine[] = [
    ...params.cashByAccount.map<ReconciliationLine>((c) => ({
      label: `Cash: ${c.accountName}`,
      amount: D(c.amount).toFixed(2),
      includedInNav: true,
      lineType: "physical_cash",
    })),
    ...params.assetPositions
      .filter((p) => p.closePriceD !== null)
      .map<ReconciliationLine>((p) => ({
        label: `Asset MTM: ${p.ticker}`,
        amount: D(p.quantity).times(D(p.closePriceD as string)).toFixed(2),
        includedInNav: true,
        lineType: "physical_asset_mtm",
      })),
    ...perAllocation.map<ReconciliationLine>(({ allocation, amount }) => ({
      label: `Pending investment exclusion: ${allocation.investmentRequestId} (${allocation.allocationType})`,
      amount: amount.negated().toFixed(2),
      includedInNav: true,
      lineType: "pending_investment_exclusion",
      relatedEntityType: "investment_request",
      relatedEntityId: allocation.investmentRequestId,
    })),
    {
      label: "Liability: existing fee payable",
      amount: liabilities.existingFeePayable.negated().toFixed(2),
      includedInNav: true,
      lineType: "liability_fee_payable",
    },
    {
      label: "Liability: existing costs payable",
      amount: liabilities.existingCostsPayable.negated().toFixed(2),
      includedInNav: true,
      lineType: "liability_costs_payable",
    },
    {
      label: "Liability: existing taxes payable",
      amount: liabilities.existingTaxesPayable.negated().toFixed(2),
      includedInNav: true,
      lineType: "liability_taxes_payable",
    },
    {
      label: "Liability: existing redemptions payable",
      amount: liabilities.existingRedemptionsPayable.negated().toFixed(2),
      includedInNav: true,
      lineType: "liability_redemptions_payable",
    },
    {
      label: "Fee provision today",
      amount: liabilities.feeProvisionToday.negated().toFixed(2),
      includedInNav: true,
      lineType: "fee_provision_today",
    },
  ];

  return {
    physical,
    pendingExclusionTotal,
    perAllocation,
    liabilities,
    preBatchEconomicNav,
    reconciliation,
  };
};
