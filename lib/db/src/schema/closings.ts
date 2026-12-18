import { pgTable, text, uuid, numeric, timestamp, date, jsonb, integer, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { products, DEC_28_8, DEC_20_2, DEC_20_8 } from "./products";
import { investmentRequests } from "./events";

export const dailyClosings = pgTable(
  "daily_closings",
  {
    productId: uuid("product_id").notNull().references(() => products.id),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    status: text("status", { enum: ["open", "closing", "closed", "reopened"] }).notNull().default("open"),
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    reopenedReason: text("reopened_reason"),
    requiresRecalc: boolean("requires_recalc").notNull().default(false),
    calculationRunId: uuid("calculation_run_id"),
  },
  (t) => [uniqueIndex("daily_closings_product_date_uniq").on(t.productId, t.businessDate)],
);

export const navSnapshots = pgTable(
  "nav_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    preBatchEconomicNav: numeric("pre_batch_economic_nav", DEC_20_2).notNull(),
    unitsOutstandingBeforeBatch: numeric("units_outstanding_before_batch", DEC_28_8).notNull(),
    officialCota: numeric("official_cota", DEC_20_8).notNull(),
    postBatchEconomicNav: numeric("post_batch_economic_nav", DEC_20_2).notNull(),
    unitsOutstandingAfterBatch: numeric("units_outstanding_after_batch", DEC_28_8).notNull(),
    feeProvisionToday: numeric("fee_provision_today", DEC_20_2).notNull(),
    batchInvestmentAmount: numeric("batch_investment_amount", DEC_20_2).notNull(),
    batchUnitsIssued: numeric("batch_units_issued", DEC_28_8).notNull(),
    batchRedemptionAmount: numeric("batch_redemption_amount", DEC_20_2).notNull(),
    batchUnitsBurned: numeric("batch_units_burned", DEC_28_8).notNull(),
    redemptionsPayableCreated: numeric("redemptions_payable_created", DEC_20_2).notNull(),
    pendingInvestmentExclusionReleased: numeric("pending_investment_exclusion_released", DEC_20_2).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("nav_snapshots_product_date_uniq").on(t.productId, t.businessDate)],
);

export const navBreakdownLines = pgTable("nav_breakdown_lines", {
  id: uuid("id").defaultRandom().primaryKey(),
  snapshotId: uuid("snapshot_id").notNull().references(() => navSnapshots.id),
  lineType: text("line_type").notNull(),
  label: text("label").notNull(),
  amount: numeric("amount", DEC_20_2).notNull(),
  includedInNav: boolean("included_in_nav").notNull(),
  relatedEntityType: text("related_entity_type"),
  relatedEntityId: text("related_entity_id"),
});

export const cotaHistory = pgTable(
  "cota_history",
  {
    productId: uuid("product_id").notNull().references(() => products.id),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    cotaValue: numeric("cota_value", DEC_20_8).notNull(),
    unitsOutstandingAfterBatch: numeric("units_outstanding_after_batch", DEC_28_8).notNull(),
    snapshotId: uuid("snapshot_id").notNull().references(() => navSnapshots.id),
  },
  (t) => [uniqueIndex("cota_history_product_date_uniq").on(t.productId, t.businessDate)],
);

export const calculationRuns = pgTable(
  "calculation_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    kind: text("kind", { enum: ["closing", "dry_run", "recalc"] }).notNull(),
    engineVersion: text("engine_version").notNull(),
    inputSnapshot: jsonb("input_snapshot").notNull(),
    outputSnapshot: jsonb("output_snapshot"),
    inputHash: text("input_hash").notNull(),
    outputHash: text("output_hash"),
    navBreakdown: jsonb("nav_breakdown"),
    warnings: jsonb("warnings").notNull().default("[]"),
    blockingValidations: jsonb("blocking_validations").notNull().default("[]"),
    status: text("status", { enum: ["pending", "succeeded", "blocked", "failed"] }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    startedBy: text("started_by"),
  },
);

export const pendingInvestmentAllocations = pgTable("pending_investment_allocations", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  investmentRequestId: uuid("investment_request_id").notNull().references(() => investmentRequests.id),
  allocationType: text("allocation_type", { enum: ["cash", "asset"] }).notNull(),
  cashAccountId: uuid("cash_account_id"),
  assetTicker: text("asset_ticker"),
  assetQuantity: numeric("asset_quantity", DEC_28_8),
  amountBrlAtAllocation: numeric("amount_brl_at_allocation", DEC_20_2).notNull(),
  createdAtBusinessDate: date("created_at_business_date", { mode: "string" }).notNull(),
  releasedAtBusinessDate: date("released_at_business_date", { mode: "string" }),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const feeProvisions = pgTable(
  "fee_provisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    baseNav: numeric("base_nav", DEC_20_2).notNull(),
    dailyRate: numeric("daily_rate", DEC_28_8).notNull(),
    provisionAmount: numeric("provision_amount", DEC_20_2).notNull(),
    snapshotId: uuid("snapshot_id").references(() => navSnapshots.id),
  },
  (t) => [uniqueIndex("fee_provisions_product_date_uniq").on(t.productId, t.businessDate)],
);

export const feePayments = pgTable(
  "fee_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    // Brasília-anchored operational date of the retirada da Taxa BREY.
    businessDate: date("business_date", { mode: "string" }).notNull(),
    // Wall-clock timestamp of record insertion.
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
    amount: numeric("amount", DEC_20_2).notNull(),
    cashAccountId: uuid("cash_account_id"),
    cashMovementId: uuid("cash_movement_id"),
    note: text("note"),
    // Idempotency key supplied by the client (per-submission UUID). Combined
    // with productId in a UNIQUE index so a double-click cannot duplicate.
    clientSubmissionId: text("client_submission_id").notNull(),
    createdBy: text("created_by"),
  },
  (t) => [
    uniqueIndex("fee_payments_product_client_submission_uniq").on(
      t.productId,
      t.clientSubmissionId,
    ),
  ],
);

export const redemptionPayables = pgTable("redemption_payables", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  redemptionRequestId: uuid("redemption_request_id").notNull(),
  fxPartnerUserId: text("fx_partner_user_id").notNull(),
  brlAmount: numeric("brl_amount", DEC_20_2).notNull(),
  createdAtBusinessDate: date("created_at_business_date", { mode: "string" }).notNull(),
  status: text("status", {
    enum: [
      "open",
      "payment_in_progress",
      "paid",
      "reconciled",
      "cancelled",
      "cancelled_exception",
    ],
  }).notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const auditEvents = pgTable("audit_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  actor: text("actor").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const residualLedger = pgTable("residual_ledger", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  businessDate: date("business_date", { mode: "string" }).notNull(),
  source: text("source").notNull(),
  amount: numeric("amount", DEC_20_2).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

