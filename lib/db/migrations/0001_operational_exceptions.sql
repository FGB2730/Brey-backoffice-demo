-- Migration: 0001_operational_exceptions
-- Created: 2026-06-16
-- Description: Adds the operational_exceptions table for late-event routing.
--
-- This migration is idempotent (IF NOT EXISTS everywhere) and non-destructive.
-- Apply to production with:
--   psql "$DATABASE_URL" -f lib/db/migrations/0001_operational_exceptions.sql
--
-- The test database (heliumdb_test) was bootstrapped via drizzle-kit push.
-- This SQL represents the exact delta needed for a fresh or older database.

CREATE TABLE IF NOT EXISTS operational_exceptions (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id                      UUID         NOT NULL    REFERENCES products(id),
  external_event_id               TEXT         NOT NULL,
  event_kind                      TEXT         NOT NULL    CHECK (event_kind IN ('investment', 'redemption')),
  exception_type                  TEXT         NOT NULL    CHECK (exception_type IN ('late_event_closed_cotization')),
  status                          TEXT         NOT NULL    DEFAULT 'pending_review'
                                                          CHECK (status IN (
                                                            'pending_review',
                                                            'approved_next_cotization',
                                                            'rejected',
                                                            'escalated_reprocessing'
                                                          )),
  fx_partner_user_id                   TEXT         NOT NULL,
  original_request_business_date  DATE         NOT NULL,
  original_cotization_business_date DATE       NOT NULL,
  original_payment_business_date  DATE         NOT NULL,
  suggested_cotization_business_date DATE,
  suggested_payment_business_date DATE,
  effective_cotization_business_date DATE,
  effective_payment_business_date DATE,
  received_at_utc                 TIMESTAMPTZ  NOT NULL,
  amount_brl                      NUMERIC(20,2),
  units                           NUMERIC(28,8),
  payload_snapshot                JSONB,
  resolution_reason               TEXT,
  resolved_by_operator_id         TEXT,
  resolved_by_email               TEXT,
  resolved_at                     TIMESTAMPTZ,
  resolved_fx_partner_event_id         UUID,
  created_at                      TIMESTAMPTZ  NOT NULL    DEFAULT NOW(),
  updated_at                      TIMESTAMPTZ  NOT NULL    DEFAULT NOW()
);

-- Unique constraint: one exception per (product, externalEventId) pair.
-- Guarantees idempotency when the same late event is submitted more than once.
CREATE UNIQUE INDEX IF NOT EXISTS operational_exceptions_product_external_uniq
  ON operational_exceptions (product_id, external_event_id);
