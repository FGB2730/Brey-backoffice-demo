import {
  pgTable,
  text,
  uuid,
  numeric,
  timestamp,
  date,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { products, DEC_28_8, DEC_20_2 } from "./products";

export const operationalExceptions = pgTable(
  "operational_exceptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id").notNull().references(() => products.id),
    externalEventId: text("external_event_id").notNull(),
    eventKind: text("event_kind", { enum: ["investment", "redemption"] }).notNull(),
    exceptionType: text("exception_type", {
      enum: ["late_event_closed_cotization"],
    }).notNull(),
    status: text("status", {
      enum: [
        "pending_review",
        "approved_next_cotization",
        "rejected",
        "escalated_reprocessing",
      ],
    })
      .notNull()
      .default("pending_review"),
    fxPartnerUserId: text("fx_partner_user_id").notNull(),
    originalRequestBusinessDate: date("original_request_business_date", {
      mode: "string",
    }).notNull(),
    originalCotizationBusinessDate: date("original_cotization_business_date", {
      mode: "string",
    }).notNull(),
    originalPaymentBusinessDate: date("original_payment_business_date", {
      mode: "string",
    }).notNull(),
    suggestedCotizationBusinessDate: date("suggested_cotization_business_date", {
      mode: "string",
    }),
    suggestedPaymentBusinessDate: date("suggested_payment_business_date", {
      mode: "string",
    }),
    effectiveCotizationBusinessDate: date("effective_cotization_business_date", {
      mode: "string",
    }),
    effectivePaymentBusinessDate: date("effective_payment_business_date", {
      mode: "string",
    }),
    receivedAtUtc: timestamp("received_at_utc", { withTimezone: true }).notNull(),
    amountBrl: numeric("amount_brl", DEC_20_2),
    units: numeric("units", DEC_28_8),
    payloadSnapshot: jsonb("payload_snapshot"),
    resolutionReason: text("resolution_reason"),
    resolvedByOperatorId: text("resolved_by_operator_id"),
    resolvedByEmail: text("resolved_by_email"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    // Set to the fx_partner_events.id created on approval (null until then).
    resolvedFxPartnerEventId: uuid("resolved_fx_partner_event_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("operational_exceptions_product_external_uniq").on(
      t.productId,
      t.externalEventId,
    ),
  ],
);
