import { pgTable, text, uuid, numeric, timestamp, date, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { products, DEC_28_8, DEC_20_2, DEC_20_8 } from "./products";

export const fxPartnerEvents = pgTable(
  "fx_partner_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    kind: text("kind", { enum: ["investment", "redemption"] }).notNull(),
    source: text("source").notNull().default("manual"),
    externalEventId: text("external_event_id").notNull(),
    transactionId: text("transaction_id"),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    brlAmount: numeric("brl_amount", DEC_20_2),
    units: numeric("units", DEC_28_8),
    receivedAtUtc: timestamp("received_at_utc", { withTimezone: true }).notNull(),
    requestBusinessDate: date("request_business_date", { mode: "string" }).notNull(),
    cotizationBusinessDate: date("cotization_business_date", { mode: "string" }).notNull(),
    paymentBusinessDate: date("payment_business_date", { mode: "string" }).notNull(),
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("fx_partner_events_external_uniq").on(t.productId, t.source, t.externalEventId),
    uniqueIndex("fx_partner_events_txn_uniq").on(t.productId, t.transactionId),
  ],
);

export const investmentRequests = pgTable(
  "investment_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull().references(() => fxPartnerEvents.id),
    productId: uuid("product_id").notNull().references(() => products.id),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    brlAmount: numeric("brl_amount", DEC_20_2).notNull(),
    requestBusinessDate: date("request_business_date", { mode: "string" }).notNull(),
    cotizationBusinessDate: date("cotization_business_date", { mode: "string" }).notNull(),
    status: text("status", {
      enum: ["received", "pending_cotization", "cotized", "rejected"],
    }).notNull().default("pending_cotization"),
    cotizedAt: timestamp("cotized_at", { withTimezone: true }),
    cotaUsed: numeric("cota_used", DEC_20_8),
    unitsIssued: numeric("units_issued", DEC_28_8),
  },
);

export const redemptionRequests = pgTable(
  "redemption_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull().references(() => fxPartnerEvents.id),
    productId: uuid("product_id").notNull().references(() => products.id),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    unitsRequested: numeric("units_requested", DEC_28_8).notNull(),
    requestBusinessDate: date("request_business_date", { mode: "string" }).notNull(),
    cotizationBusinessDate: date("cotization_business_date", { mode: "string" }).notNull(),
    paymentBusinessDate: date("payment_business_date", { mode: "string" }).notNull(),
    status: text("status", {
      enum: ["received", "blocked", "cotized", "payable_created", "paid", "reconciled", "cancelled"],
    }).notNull().default("blocked"),
    cotizedAt: timestamp("cotized_at", { withTimezone: true }),
    cotaUsed: numeric("cota_used", DEC_20_8),
    brlAmountDue: numeric("brl_amount_due", DEC_20_2),
  },
);

export const capitalFlowBatches = pgTable(
  "capital_flow_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    cotizationBusinessDate: date("cotization_business_date", { mode: "string" }).notNull(),
    status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
    netInvestmentBrl: numeric("net_investment_brl", DEC_20_2),
    netRedemptionUnits: numeric("net_redemption_units", DEC_28_8),
    liquidityDecision: jsonb("liquidity_decision"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("capital_flow_batches_product_date_uniq").on(t.productId, t.cotizationBusinessDate)],
);
