// Phase 4 — Liquidity planning, redemption payable lifecycle, and manual
// FX Partner payout tracking.
//
// Important invariants enforced by Phase 4 services (not by these schema rows
// alone):
//   - Liquidity planning never writes to nav_snapshots / cota_history /
//     unit_ledger / nav_breakdown_lines.
//   - Bridge allocations never issue/burn units; they are purely operational
//     traceability of pending-investment cash temporarily covering a
//     redemption payable.
//   - Payout transitions never recompute NAV/cota.
//   - Marking a payout "paid" creates exactly one cash_movements debit; the
//     cents amount equals redemption_payables.brl_amount unless an admin
//     uses forceAmountOverride (audit-logged).
import {
  pgTable,
  text,
  uuid,
  numeric,
  integer,
  timestamp,
  date,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { products, DEC_28_8, DEC_20_2, DEC_20_8 } from "./products";
import { investmentRequests, redemptionRequests } from "./events";
import { redemptionPayables } from "./closings";
import { trades } from "./ledgers";

// One liquidity plan per pending redemption (UNIQUE by redemption_request_id).
// Refreshed every time inputs change (free cash, bridge allocations, latest
// price). Holds the operator-facing estimate of "what cash do we need by
// expected_payment_business_date and how much LFTS11 should we sell".
export const liquidityPlans = pgTable(
  "liquidity_plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    redemptionRequestId: uuid("redemption_request_id")
      .notNull()
      .references(() => redemptionRequests.id),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    unitsBlocked: numeric("units_blocked", DEC_28_8).notNull(),
    requestBusinessDate: date("request_business_date", { mode: "string" }).notNull(),
    cotizationBusinessDate: date("cotization_business_date", { mode: "string" }).notNull(),
    expectedPaymentBusinessDate: date("expected_payment_business_date", {
      mode: "string",
    }).notNull(),
    latestOfficialCota: numeric("latest_official_cota", DEC_20_8),
    estimatedBrlAmount: numeric("estimated_brl_amount", DEC_20_2),
    finalBrlAmount: numeric("final_brl_amount", DEC_20_2),
    freeOperationalCashSnapshot: numeric(
      "free_operational_cash_snapshot",
      DEC_20_2,
    ).notNull().default("0"),
    pendingInvestmentCashAvailable: numeric(
      "pending_investment_cash_available",
      DEC_20_2,
    ).notNull().default("0"),
    pendingInvestmentCashAllocatedAsBridge: numeric(
      "pending_investment_cash_allocated_as_bridge",
      DEC_20_2,
    ).notNull().default("0"),
    estimatedNetCashNeed: numeric(
      "estimated_net_cash_need",
      DEC_20_2,
    ).notNull().default("0"),
    latestLfts11Price: numeric("latest_lfts11_price", DEC_20_8),
    suggestedLfts11Qty: integer("suggested_lfts11_qty").notNull().default(0),
    estimatedSettlementDate: date("estimated_settlement_date", { mode: "string" }),
    linkedTradeId: uuid("linked_trade_id").references(() => trades.id),
    status: text("status", {
      enum: [
        "no_sale_needed",
        "sale_suggested",
        "sale_registered",
        "cash_settled",
        "shortfall",
        "final_amount_confirmed",
      ],
    }).notNull().default("sale_suggested"),
    lastEstimatedAt: timestamp("last_estimated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    finalConfirmedAt: timestamp("final_confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("liquidity_plans_request_uniq").on(t.redemptionRequestId),
    // A single trade can cover at most one liquidity plan.
    // NULL values are excluded from unique enforcement (standard PostgreSQL behaviour),
    // so plans without a linked trade are not affected.
    uniqueIndex("liquidity_plans_linked_trade_uniq").on(t.linkedTradeId),
  ],
);

// Explicit traceability of pending-investment cash used as a liquidity bridge
// to a specific redemption. Does NOT issue units, NOT burn units, NOT enter
// NAV before cotization, NOT alter cota. It is purely an operational tag the
// service uses to derive "ETF sale need after bridge".
export const liquidityBridgeAllocations = pgTable(
  "liquidity_bridge_allocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    liquidityPlanId: uuid("liquidity_plan_id")
      .notNull()
      .references(() => liquidityPlans.id),
    investmentRequestId: uuid("investment_request_id")
      .notNull()
      .references(() => investmentRequests.id),
    redemptionRequestId: uuid("redemption_request_id")
      .notNull()
      .references(() => redemptionRequests.id),
    redemptionPayableId: uuid("redemption_payable_id").references(
      () => redemptionPayables.id,
    ),
    amountBrl: numeric("amount_brl", DEC_20_2).notNull(),
    status: text("status", {
      enum: ["planned", "used", "released", "cancelled"],
    }).notNull().default("planned"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    createdBy: text("created_by"),
    reason: text("reason"),
  },
);

// One operational payment instruction per payable. Append-only history in
// status_history jsonb. Status mutation is the only allowed in-place edit on
// this row plus the timestamps/refs set at that transition.
export const fxPartnerPayouts = pgTable(
  "fx_partner_payouts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    redemptionPayableId: uuid("redemption_payable_id")
      .notNull()
      .references(() => redemptionPayables.id),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    brlAmount: numeric("brl_amount", DEC_20_2).notNull(),
    status: text("status", {
      enum: [
        "ready_to_send",
        "sent_to_fx_partner",
        "processing",
        "paid",
        "failed",
        "cancelled",
        "reconciled",
      ],
    }).notNull().default("ready_to_send"),
    expectedPaymentBusinessDate: date("expected_payment_business_date", {
      mode: "string",
    }).notNull(),
    externalRef: text("external_ref"),
    cashAccountId: uuid("cash_account_id"),
    cashMovementId: uuid("cash_movement_id"),
    actualPaidAt: timestamp("actual_paid_at", { withTimezone: true }),
    actualPaidBusinessDate: date("actual_paid_business_date", { mode: "string" }),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    failedReason: text("failed_reason"),
    cancelledReason: text("cancelled_reason"),
    // Append-only array of {from,to,at,actor,role,note,clientSubmissionId}.
    statusHistory: jsonb("status_history").notNull().default("[]"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("fx_partner_payouts_payable_uniq").on(t.redemptionPayableId)],
);

// Per-transition idempotency. A client may safely retry a transition with the
// same (payoutId, clientSubmissionId); the original resultJson is returned and
// no duplicate cash_movements / audit_events / status_history entries are
// produced.
export const payoutTransitionIdempotency = pgTable(
  "payout_transition_idempotency",
  {
    payoutId: uuid("payout_id").notNull().references(() => fxPartnerPayouts.id),
    clientSubmissionId: text("client_submission_id").notNull(),
    toStatus: text("to_status").notNull(),
    resultJson: jsonb("result_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("payout_idem_uniq").on(t.payoutId, t.clientSubmissionId),
  ],
);
