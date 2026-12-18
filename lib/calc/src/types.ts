// All decimal-bearing fields are strings (canonical, fixed precision) at the engine
// boundary. The engine converts to Decimal internally.

export type ProductConfig = {
  id: string;
  feeRateAnnual: string; // e.g. "0.02"
  feeBasisDays: number; // e.g. 252
};

export type CashAccountInput = {
  accountName: string;
  amount: string;
};

export type AssetPositionInput = {
  ticker: string;
  quantity: string;
  closePriceD: string | null; // close price on the closing business date D
};

export type PendingAllocationInput = {
  investmentRequestId: string;
  allocationType: "cash" | "asset";
  amountBrlAtAllocation: string;
  assetTicker?: string | null;
  assetQuantity?: string | null;
};

export type InvestmentToCotize = {
  id: string; // investment_request_id
  brlAmount: string;
  fxPartnerUserId: string;
};

export type RedemptionToCotize = {
  id: string; // redemption_request_id
  unitsBlocked: string;
  fxPartnerUserId: string;
};

export type ClosingInput = {
  engineVersion: string;
  productId: string;
  businessDate: string; // YYYY-MM-DD
  product: ProductConfig;

  // Prior-day state
  previousPostBatchEconomicNav: string; // fee base
  previousOfficialCota: string; // cota from prior closing or opening balance
  unitsOutstandingBeforeBatch: string;

  // Physical state at end of D
  cashByAccount: CashAccountInput[];
  assetPositions: AssetPositionInput[];

  // Pending investment exclusions still open at start of D's closing
  pendingAllocations: PendingAllocationInput[];

  // Liabilities/provisions present at start of closing (excluding today's fee)
  existingFeePayable: string;
  existingCostsPayable: string;
  existingTaxesPayable: string;
  existingRedemptionsPayable: string;

  // Events whose cotizationBusinessDate = businessDate
  investmentsToCotize: InvestmentToCotize[];
  redemptionsToCotize: RedemptionToCotize[];
};

export type ReconciliationLine = {
  label: string;
  amount: string; // signed
  includedInNav: boolean;
  lineType:
    | "physical_cash"
    | "physical_asset_mtm"
    | "pending_investment_exclusion"
    | "liability_fee_payable"
    | "liability_costs_payable"
    | "liability_taxes_payable"
    | "liability_redemptions_payable"
    | "fee_provision_today";
  relatedEntityType?: string;
  relatedEntityId?: string;
};

export type CotizedInvestment = {
  id: string;
  fxPartnerUserId: string;
  brlAmount: string;
  cotaUsed: string;
  unitsIssued: string;
  pendingExclusionReleased: string;
};

export type CotizedRedemption = {
  id: string;
  fxPartnerUserId: string;
  unitsBurned: string;
  cotaUsed: string;
  brlAmountDue: string;
};

export type ValidationFinding = {
  code: string;
  message: string;
};

export type ClosingOutput = {
  engineVersion: string;
  productId: string;
  businessDate: string;

  preBatchEconomicNav: string;
  unitsOutstandingBeforeBatch: string;
  officialCota: string;
  postBatchEconomicNav: string;
  unitsOutstandingAfterBatch: string;
  feeProvisionToday: string;

  batchInvestmentAmount: string;
  batchUnitsIssued: string;
  batchRedemptionAmount: string;
  batchUnitsBurned: string;
  redemptionsPayableCreated: string;
  pendingInvestmentExclusionReleased: string;

  reconciliation: ReconciliationLine[];
  cotizedInvestments: CotizedInvestment[];
  cotizedRedemptions: CotizedRedemption[];

  warnings: string[];
  blockingValidations: ValidationFinding[];
};
