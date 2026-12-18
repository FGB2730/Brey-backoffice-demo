import { pgTable, text, uuid, numeric, timestamp, date, primaryKey, uniqueIndex } from "drizzle-orm/pg-core";
import { products, DEC_28_8, DEC_20_2, DEC_20_8 } from "./products";

// Append-only ledger of unit movements — PRIMARY SOURCE OF TRUTH for both
// outstanding and blocked units. Two signed deltas per row:
//
//   movement_type    | units_delta_outstanding | units_delta_blocked
//   ---------------- | ----------------------- | -------------------
//   opening_balance  | +X (or +blocked too)    | +Y (rarely)
//   issuance         | +X                      | 0
//   block            | 0                       | +X
//   unblock          | 0                       | -X
//   redemption_burn  | -X                      | -X   (burn from blocked)
//   adjustment       | signed                  | signed
//
// Reconciliation invariants (per product, all users):
//   SUM(units_delta_outstanding) == nav_snapshots.units_outstanding_after_batch
//   per user: outstanding_user = SUM(units_delta_outstanding) for that user
//             blocked_user     = SUM(units_delta_blocked) for that user
//             available_user   = outstanding_user - blocked_user
// fx_partner_user_positions_snapshot is a derived cache, NOT the source of truth.
export const unitLedger = pgTable("unit_ledger", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  fxPartnerUserId: text("fx_partner_user_id").notNull(),
  movementType: text("movement_type", {
    enum: ["opening_balance", "issuance", "block", "unblock", "redemption_burn", "adjustment"],
  }).notNull(),
  unitsDeltaOutstanding: numeric("units_delta_outstanding", DEC_28_8).notNull().default("0"),
  unitsDeltaBlocked: numeric("units_delta_blocked", DEC_28_8).notNull().default("0"),
  businessDate: date("business_date", { mode: "string" }).notNull(),
  cotaUsed: numeric("cota_used", DEC_20_8),
  relatedEntityType: text("related_entity_type"),
  relatedEntityId: text("related_entity_id"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdBy: text("created_by"),
});

// Cash accounts (snapshot table — derived from cash_movements).
export const cashAccounts = pgTable("cash_accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["bank", "broker", "transitional_investments", "residual"] }).notNull(),
  currentBalance: numeric("current_balance", DEC_20_2).notNull().default("0"),
});

export const cashMovements = pgTable("cash_movements", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  accountId: uuid("account_id").notNull().references(() => cashAccounts.id),
  amount: numeric("amount", DEC_20_2).notNull(), // signed
  reason: text("reason").notNull(),
  relatedEntityType: text("related_entity_type"),
  relatedEntityId: text("related_entity_id"),
  businessDate: date("business_date", { mode: "string" }).notNull(),
  // Structured bank/PIX/FX Partner reference set when the operator records
  // a real-world payment. Used by reconciliation to match against the
  // payout's externalRef.
  bankRef: text("bank_ref"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdBy: text("created_by"),
});

// Assets and asset positions (snapshot derived from asset_movements).
export const assets = pgTable("assets", {
  id: uuid("id").defaultRandom().primaryKey(),
  ticker: text("ticker").notNull().unique(),
  kind: text("kind", { enum: ["etf", "bond", "cash"] }).notNull(),
  decimalsQty: text("decimals_qty").notNull().default("0"),
});

export const assetPositions = pgTable(
  "asset_positions",
  {
    productId: uuid("product_id").notNull().references(() => products.id),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    quantity: numeric("quantity", DEC_28_8).notNull().default("0"),
    avgCost: numeric("avg_cost", DEC_20_8).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.assetId] })],
);

export const assetMovements = pgTable("asset_movements", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  assetId: uuid("asset_id").notNull().references(() => assets.id),
  movementType: text("movement_type", { enum: ["opening_balance", "buy", "sell", "adjustment"] }).notNull(),
  quantity: numeric("quantity", DEC_28_8).notNull(), // signed
  unitPrice: numeric("unit_price", DEC_20_8),
  grossAmount: numeric("gross_amount", DEC_20_2),
  costsTotal: numeric("costs_total", DEC_20_2),
  tradeId: uuid("trade_id"),
  businessDate: date("business_date", { mode: "string" }).notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdBy: text("created_by"),
});

export const assetPrices = pgTable(
  "asset_prices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    assetId: uuid("asset_id").notNull().references(() => assets.id),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    closePrice: numeric("close_price", DEC_20_8).notNull(),
    source: text("source").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("asset_prices_asset_date_uniq").on(t.assetId, t.businessDate)],
);

// Trades & brokerage notes
export const brokerageNotes = pgTable("brokerage_notes", {
  id: uuid("id").defaultRandom().primaryKey(),
  broker: text("broker"),
  noteNumber: text("note_number"),
  tradeDate: date("trade_date", { mode: "string" }).notNull(),
  fileUrl: text("file_url"),
  manualEntry: text("manual_entry").notNull().default("true"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const trades = pgTable("trades", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").notNull().references(() => products.id),
  assetId: uuid("asset_id").notNull().references(() => assets.id),
  side: text("side", { enum: ["buy", "sell"] }).notNull(),
  quantity: numeric("quantity", DEC_28_8).notNull(),
  grossPrice: numeric("gross_price", DEC_20_8).notNull(),
  brokerage: numeric("brokerage", DEC_20_2).notNull().default("0"),
  b3Fees: numeric("b3_fees", DEC_20_2).notNull().default("0"),
  emoluments: numeric("emoluments", DEC_20_2).notNull().default("0"),
  taxes: numeric("taxes", DEC_20_2).notNull().default("0"),
  depositoryFees: numeric("depository_fees", DEC_20_2).notNull().default("0"),
  irrf: numeric("irrf", DEC_20_2).notNull().default("0"),
  tradeBusinessDate: date("trade_business_date", { mode: "string" }).notNull(),
  brokerageNoteId: uuid("brokerage_note_id").references(() => brokerageNotes.id),
  brokerageNoteRef: text("brokerage_note_ref"),
  fundedByPendingInvestmentId: uuid("funded_by_pending_investment_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
