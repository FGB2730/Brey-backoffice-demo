import { pgTable, text, uuid, numeric, integer, timestamp, date, jsonb, boolean, uniqueIndex, primaryKey } from "drizzle-orm/pg-core";

// Numeric column conventions
export const DEC_28_8 = { precision: 28, scale: 8 } as const;
export const DEC_20_2 = { precision: 20, scale: 2 } as const;
export const DEC_20_8 = { precision: 20, scale: 8 } as const;

export const products = pgTable("products", {
  id: uuid("id").defaultRandom().primaryKey(),
  externalId: text("external_id").notNull().unique(),
  name: text("name").notNull(),
  feeRateAnnual: numeric("fee_rate_annual", DEC_28_8).notNull().default("0.02"),
  feeBasisDays: integer("fee_basis_days").notNull().default(252),
  decimalsCota: integer("decimals_cota").notNull().default(8),
  decimalsUnits: integer("decimals_units").notNull().default(8),
  activeFrom: date("active_from", { mode: "string" }).notNull(),
  isArchived: boolean("is_archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const operators = pgTable("operators", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  role: text("role", { enum: ["admin", "operator", "viewer"] }).notNull(),
  externalAuthId: text("external_auth_id").unique(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const businessCalendar = pgTable(
  "business_calendar",
  {
    date: date("date", { mode: "string" }).primaryKey(),
    isBusinessDay: boolean("is_business_day").notNull(),
    note: text("note"),
  },
);

export const openingBalances = pgTable(
  "opening_balances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    effectiveBusinessDate: date("effective_business_date", { mode: "string" }).notNull(),
    openingCota: numeric("opening_cota", DEC_20_8).notNull(),
    openingUnitsOutstanding: numeric("opening_units_outstanding", DEC_28_8).notNull(),
    openingPostBatchEconomicNav: numeric("opening_post_batch_economic_nav", DEC_20_2).notNull(),
    openingFeePayable: numeric("opening_fee_payable", DEC_20_2).notNull().default("0"),
    openingResidual: numeric("opening_residual", DEC_20_2).notNull().default("0"),
    openingCashByAccount: jsonb("opening_cash_by_account").notNull().default("[]"),
    openingAssetPositions: jsonb("opening_asset_positions").notNull().default("[]"),
    openingUserPositions: jsonb("opening_user_positions").notNull().default("[]"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("opening_balances_product_date_uniq").on(t.productId, t.effectiveBusinessDate)],
);

export const fxPartnerUsers = pgTable(
  "fx_partner_users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    name: text("name"),
    document: text("document"),
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("fx_partner_users_product_user_uniq").on(t.productId, t.fxPartnerUserId)],
);

export const fxPartnerUserPositionsSnapshot = pgTable(
  "fx_partner_user_positions_snapshot",
  {
    productId: uuid("product_id").notNull().references(() => products.id),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    unitsTotal: numeric("units_total", DEC_28_8).notNull().default("0"),
    unitsBlocked: numeric("units_blocked", DEC_28_8).notNull().default("0"),
    unitsAvailable: numeric("units_available", DEC_28_8).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.fxPartnerUserId] })],
);
