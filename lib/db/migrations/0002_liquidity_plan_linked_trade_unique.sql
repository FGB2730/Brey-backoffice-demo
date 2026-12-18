-- Migration: 0002_liquidity_plan_linked_trade_unique
-- Created: 2026-06-18
-- Description: Prevents the same trade from being linked to two different
--              liquidity plans by adding a unique index on
--              liquidity_plans.linked_trade_id.
--
-- PostgreSQL UNIQUE indexes naturally allow multiple NULL rows, so plans
-- that have no linked trade (linked_trade_id IS NULL) are unaffected.
--
-- This migration is idempotent (IF NOT EXISTS) and non-destructive.
-- Apply to production with:
--   psql "$DATABASE_URL" -f lib/db/migrations/0002_liquidity_plan_linked_trade_unique.sql
--
-- The test database (heliumdb_test) is kept in sync via drizzle-kit push
-- during CI; this SQL represents the exact delta for any environment that
-- was provisioned before this migration.

CREATE UNIQUE INDEX IF NOT EXISTS liquidity_plans_linked_trade_uniq
  ON liquidity_plans (linked_trade_id);
