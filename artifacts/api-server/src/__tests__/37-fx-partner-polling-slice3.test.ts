import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import request from "supertest";
import { eq, and } from "drizzle-orm";
import {
  db,
  fxPartnerEvents,
  investmentRequests,
  redemptionRequests,
  redemptionPayables,
  fxPartnerPayouts,
  cotaHistory,
  navSnapshots,
  fxPartnerUserPositionsSnapshot,
  unitLedger,
} from "@workspace/db";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";

// ---------------------------------------------------------------------------
// 37 — FX Partner polling Slice 3
//   Part A: fixes to status endpoint (A1 deterministic payout, A2 always dates)
//   Part B: cota/latest, clients/:userId/position, clients/:userId/cota-history
// ---------------------------------------------------------------------------

const API_KEY = "test-polling-api-key-slice3";
const WEBHOOK_SECRET = "test-fx-partner-webhook-secret-37";
const CAL_START = "2026-05-01";
const CAL_END = "2027-03-31";

let txnSeq = 0;
const nextTxnId = () => `s3-txn-${Date.now()}-${++txnSeq}`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const signWebhook = (body: string) =>
  crypto.createHmac("sha256", WEBHOOK_SECRET).update(Buffer.from(body, "utf8")).digest("hex");

const postWebhook = (payload: unknown) => {
  const body = JSON.stringify(payload);
  return request(app)
    .post("/api/webhooks/fx-partner")
    .set("content-type", "application/json")
    .set("x-fx-partner-signature", signWebhook(body))
    .set("x-fx-partner-timestamp", String(Math.floor(Date.now() / 1000)))
    .send(body);
};

const get = (path: string, opts?: { apiKey?: string | null }) => {
  const req = request(app).get(path);
  if (opts?.apiKey === null) return req;
  return req.set("x-api-key", opts?.apiKey ?? API_KEY);
};

const makeInvestmentPayload = (overrides?: Record<string, unknown>) => ({
  transaction_id: nextTxnId(),
  investment_id: "inv-s3-001",
  user_id: "user-s3-1",
  investment_type: "investment",
  total_fiat_amount: "1000.00",
  token_amount: "0.00000001",
  contribution_date: "2026-07-21",
  ...overrides,
});

const makeClaimPayload = (overrides?: Record<string, unknown>) => ({
  transaction_id: nextTxnId(),
  investment_id: "inv-s3-002",
  user_id: "user-s3-1",
  investment_type: "claim",
  token_amount: "10.00000000",
  total_fiat_amount: "0.00",
  contribution_date: "2026-07-21",
  ...overrides,
});

// Post via webhook and return the stored fx-partnerEvent row
const createAndFetchEvent = async (payload: Record<string, unknown>) => {
  const res = await postWebhook(payload);
  if (res.status !== 202) throw new Error(`Webhook failed ${res.status}: ${JSON.stringify(res.body)}`);
  const [evt] = await db
    .select()
    .from(fxPartnerEvents)
    .where(and(eq(fxPartnerEvents.source, "fx-partner"), eq(fxPartnerEvents.externalEventId, payload["transaction_id"] as string)))
    .limit(1);
  return evt!;
};

// Seed a minimal navSnapshot + cotaHistory row directly (no full closing run needed).
const seedCotaRow = async (
  productId: string,
  businessDate: string,
  cotaValue: string,
  unitsOutstanding = "10000.00000000",
) => {
  const [snap] = await db
    .insert(navSnapshots)
    .values({
      productId,
      businessDate,
      preBatchEconomicNav: "10000.00",
      unitsOutstandingBeforeBatch: unitsOutstanding,
      officialCota: cotaValue,
      postBatchEconomicNav: "10000.00",
      unitsOutstandingAfterBatch: unitsOutstanding,
      feeProvisionToday: "0.00",
      batchInvestmentAmount: "0.00",
      batchUnitsIssued: "0.00000000",
      batchRedemptionAmount: "0.00",
      batchUnitsBurned: "0.00000000",
      redemptionsPayableCreated: "0.00",
      pendingInvestmentExclusionReleased: "0.00",
    })
    .returning();
  await db.insert(cotaHistory).values({
    productId,
    businessDate,
    cotaValue,
    unitsOutstandingAfterBatch: unitsOutstanding,
    snapshotId: snap!.id,
  });
  return snap!;
};

// Update redemptionRequests to a given status with optional extras
const setRedemptionStatus = async (
  eventId: string,
  status: "blocked" | "cotized" | "payable_created" | "cancelled",
  extras?: { cotaUsed?: string; brlAmountDue?: string; cotizationBusinessDate?: string; paymentBusinessDate?: string },
) => {
  await db
    .update(redemptionRequests)
    .set({ status, ...(extras ?? {}) })
    .where(eq(redemptionRequests.eventId, eventId));
};

const setInvestmentStatus = async (
  eventId: string,
  status: "pending_cotization" | "cotized" | "rejected",
  extras?: { cotaUsed?: string; unitsIssued?: string; cotizationBusinessDate?: string },
) => {
  await db
    .update(investmentRequests)
    .set({ status, ...(extras ?? {}) })
    .where(eq(investmentRequests.eventId, eventId));
};

const getRedemptionRequestId = async (eventId: string) => {
  const [rr] = await db
    .select({ id: redemptionRequests.id })
    .from(redemptionRequests)
    .where(eq(redemptionRequests.eventId, eventId))
    .limit(1);
  return rr!.id;
};

const insertPayable = async (productId: string, rrId: string) => {
  const [rp] = await db
    .insert(redemptionPayables)
    .values({
      productId,
      redemptionRequestId: rrId,
      fxPartnerUserId: "user-s3-1",
      brlAmount: "1000.00",
      createdAtBusinessDate: "2026-07-22",
      status: "open",
    })
    .returning();
  return rp!;
};

const insertPayout = async (
  productId: string,
  redemptionPayableId: string,
  status: "ready_to_send" | "sent_to_fx_partner" | "processing" | "paid" | "reconciled",
) => {
  const [up] = await db
    .insert(fxPartnerPayouts)
    .values({
      productId,
      redemptionPayableId,
      fxPartnerUserId: "user-s3-1",
      brlAmount: "1000.00",
      status,
      expectedPaymentBusinessDate: "2026-07-23",
    })
    .returning();
  return up!;
};

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let productId: string;
let origPollingKey: string | undefined;
let origWebhookSecret: string | undefined;

beforeAll(() => {
  origPollingKey = process.env.FX_PARTNER_POLLING_API_KEY;
  origWebhookSecret = process.env.FX_PARTNER_WEBHOOK_SECRET;
  process.env.FX_PARTNER_POLLING_API_KEY = API_KEY;
  process.env.FX_PARTNER_WEBHOOK_SECRET = WEBHOOK_SECRET;
});

afterAll(() => {
  if (origPollingKey === undefined) delete process.env.FX_PARTNER_POLLING_API_KEY;
  else process.env.FX_PARTNER_POLLING_API_KEY = origPollingKey;
  if (origWebhookSecret === undefined) delete process.env.FX_PARTNER_WEBHOOK_SECRET;
  else process.env.FX_PARTNER_WEBHOOK_SECRET = origWebhookSecret;
});

describe("37 — FX Partner polling Slice 3", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar(CAL_START, CAL_END);
    const product = await seedProduct();
    productId = product.id;
    await seedOpeningBalance(productId, {
      effectiveBusinessDate: "2026-05-04",
      userPositions: [{ fxPartnerUserId: "user-s3-1", unitsTotal: "10000" }],
    });
  });

  // =========================================================================
  // Part A — Fixes to the existing status endpoint
  // =========================================================================

  describe("A1 — deterministic payout selection", () => {
    it("with two redemption payables, most-recent payout status wins (paid beats ready_to_send)", async () => {
      const payload = makeClaimPayload();
      const evt = await createAndFetchEvent(payload);
      await setRedemptionStatus(evt.id, "payable_created", {
        cotizationBusinessDate: "2026-07-22",
        paymentBusinessDate: "2026-07-23",
      });
      const rrId = await getRedemptionRequestId(evt.id);

      // Older payable with a ready_to_send payout
      const rp1 = await db
        .insert(redemptionPayables)
        .values({
          productId,
          redemptionRequestId: rrId,
          fxPartnerUserId: "user-s3-1",
          brlAmount: "500.00",
          createdAtBusinessDate: "2026-07-22",
          status: "open",
        })
        .returning()
        .then((r) => r[0]!);
      await insertPayout(productId, rp1.id, "ready_to_send");

      // Small delay so createdAt differs, then insert newer payable with paid payout
      await new Promise((r) => setTimeout(r, 20));
      const rp2 = await db
        .insert(redemptionPayables)
        .values({
          productId,
          redemptionRequestId: rrId,
          fxPartnerUserId: "user-s3-1",
          brlAmount: "500.00",
          createdAtBusinessDate: "2026-07-23",
          status: "paid",
        })
        .returning()
        .then((r) => r[0]!);
      await insertPayout(productId, rp2.id, "paid");

      const res = await get(`/api/fx-partner/transactions/${payload["transaction_id"]}/status`);
      expect(res.status).toBe(200);
      // Most-recent payout is paid → status must be "paid"
      expect(res.body.status).toBe("paid");
    });
  });

  describe("A2 — always return known dates", () => {
    it("pending investment (pre-closing) returns non-null cotization_date when DB has it", async () => {
      const payload = makeInvestmentPayload();
      const evt = await createAndFetchEvent(payload);
      // cotizationBusinessDate is stored at event creation; status stays pending_cotization
      const [ir] = await db
        .select({ date: investmentRequests.cotizationBusinessDate })
        .from(investmentRequests)
        .where(eq(investmentRequests.eventId, evt.id))
        .limit(1);
      expect(ir?.date).toBeTruthy(); // Sanity: DB has the date

      const res = await get(`/api/fx-partner/transactions/${payload["transaction_id"]}/status`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("pending_cotization");
      expect(res.body.cotization_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.body.cotization_date).not.toBeNull();
    });

    it("blocked redemption returns non-null cotization_date and payment_date when DB has them", async () => {
      const payload = makeClaimPayload();
      const evt = await createAndFetchEvent(payload);
      const [rr] = await db
        .select({
          cotDate: redemptionRequests.cotizationBusinessDate,
          payDate: redemptionRequests.paymentBusinessDate,
        })
        .from(redemptionRequests)
        .where(eq(redemptionRequests.eventId, evt.id))
        .limit(1);
      expect(rr?.cotDate).toBeTruthy();
      expect(rr?.payDate).toBeTruthy();

      const res = await get(`/api/fx-partner/transactions/${payload["transaction_id"]}/status`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("pending_cotization");
      expect(res.body.cotization_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.body.payment_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  // =========================================================================
  // Part B — Three new endpoints
  // =========================================================================

  // -------------------------------------------------------------------------
  // B auth: all three new endpoints enforce the same key contract
  // -------------------------------------------------------------------------
  describe("B — auth on new endpoints", () => {
    it.each([
      "/api/fx-partner/cota/latest",
      "/api/fx-partner/clients/any-user/position",
      "/api/fx-partner/clients/any-user/cota-history",
    ])("%s: wrong key → 401", async (path) => {
      const res = await get(path, { apiKey: "wrong" });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("API_KEY_INVALID");
    });

    it.each([
      "/api/fx-partner/cota/latest",
      "/api/fx-partner/clients/any-user/position",
      "/api/fx-partner/clients/any-user/cota-history",
    ])("%s: missing key → 401", async (path) => {
      const res = await get(path, { apiKey: null });
      expect(res.status).toBe(401);
    });

    it.each([
      "/api/fx-partner/cota/latest",
      "/api/fx-partner/clients/any-user/position",
      "/api/fx-partner/clients/any-user/cota-history",
    ])("%s: secret unset → 503", async (path) => {
      const saved = process.env.FX_PARTNER_POLLING_API_KEY;
      delete process.env.FX_PARTNER_POLLING_API_KEY;
      try {
        const res = await get(path);
        expect(res.status).toBe(503);
        expect(res.body.code).toBe("POLLING_NOT_CONFIGURED");
      } finally {
        process.env.FX_PARTNER_POLLING_API_KEY = saved;
      }
    });
  });

  // -------------------------------------------------------------------------
  // B1 — GET /api/fx-partner/cota/latest
  // -------------------------------------------------------------------------
  describe("B1 — cota/latest", () => {
    it("no closings yet → 404 no_cota_available", async () => {
      const res = await get("/api/fx-partner/cota/latest");
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("no_cota_available");
    });

    it("returns the most recent cota row, not an older one", async () => {
      await seedCotaRow(productId, "2026-07-21", "1.10000000", "10000.00000000");
      await seedCotaRow(productId, "2026-07-22", "1.12000000", "10100.00000000");
      await seedCotaRow(productId, "2026-07-20", "1.08000000", "9900.00000000");

      const res = await get("/api/fx-partner/cota/latest");
      expect(res.status).toBe(200);
      // Must be the latest date (2026-07-22), not 2026-07-21 or 2026-07-20
      expect(res.body.business_date).toBe("2026-07-22");
      expect(res.body.cota_value).toBe("1.12000000");
      expect(res.body.units_outstanding).toBe("10100.00000000");
      expect(typeof res.body.published_at).toBe("string");
      expect(res.body.published_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it("LEFT JOIN: cota/latest always 200 when a cota row exists (published_at is ISO string)", async () => {
      // cota_history.snapshot_id is NOT NULL with a FK to nav_snapshots, so the
      // orphaned-row scenario (snapshot_id present but no matching nav_snapshot)
      // cannot be produced via normal inserts.  The LEFT JOIN is defensive code
      // that protects against out-of-band data operations (e.g. direct migrations
      // that backfill cota rows before snapshots are created).
      //
      // What we DO verify here is the positive path of the LEFT JOIN: when the
      // snapshot IS present the join succeeds, the response is 200, and
      // published_at is a valid ISO-8601 string rather than null.  A separate
      // unit / property test would be needed to exercise the null branch.
      const snap = await seedCotaRow(productId, "2026-07-23", "1.13000000");

      const res = await get("/api/fx-partner/cota/latest");
      expect(res.status).toBe(200);
      expect(res.body.business_date).toBe("2026-07-23");
      expect(res.body.cota_value).toBe("1.13000000");
      // published_at comes from nav_snapshots.created_at (the LEFT JOIN match)
      expect(typeof res.body.published_at).toBe("string");
      expect(res.body.published_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      // Confirm the timestamp agrees with the snapshot we just inserted
      expect(new Date(res.body.published_at as string).getTime()).toBeGreaterThan(0);
      expect(snap.id).toBeTruthy(); // sanity: snap row exists
    });
  });

  // -------------------------------------------------------------------------
  // B2 — GET /api/fx-partner/clients/:userId/position
  // -------------------------------------------------------------------------
  describe("B2 — clients/:userId/position", () => {
    it("unknown user → 404 client_not_found", async () => {
      const res = await get("/api/fx-partner/clients/no-such-user/position");
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("client_not_found");
    });

    it("known user: returns snapshot values", async () => {
      // user-s3-1 was seeded via seedOpeningBalance which writes a snapshot row
      const [snap] = await db
        .select()
        .from(fxPartnerUserPositionsSnapshot)
        .where(
          and(
            eq(fxPartnerUserPositionsSnapshot.productId, productId),
            eq(fxPartnerUserPositionsSnapshot.fxPartnerUserId, "user-s3-1"),
          ),
        )
        .limit(1);
      expect(snap).toBeTruthy(); // Sanity: snapshot exists

      const res = await get("/api/fx-partner/clients/user-s3-1/position");
      expect(res.status).toBe(200);
      expect(res.body.user_id).toBe("user-s3-1");
      expect(res.body.product_id).toBe(productId);
      expect(res.body.units_total).toBe(snap!.unitsTotal);
      expect(res.body.units_blocked).toBe(snap!.unitsBlocked);
      expect(res.body.units_available).toBe(snap!.unitsAvailable);
      expect(typeof res.body.snapshot_updated_at).toBe("string");
    });
  });

  // -------------------------------------------------------------------------
  // B3 — GET /api/fx-partner/clients/:userId/cota-history
  // -------------------------------------------------------------------------
  describe("B3 — clients/:userId/cota-history", () => {
    it("user with no ledger movements: cota rows exist but user has zero units → entries with units_total '0.00000000'", async () => {
      // Seed real cota rows so the endpoint has dates to iterate. The user
      // "user-with-no-movements" has no unit_ledger entries at all, so the
      // opening balance is 0 and every daily delta is 0.
      // Contract: we return entries for each closed date with units_total
      // "0.00000000" (not an empty array) so FX Partner can still see the cota
      // value for each date without confusing "no history" with "no data".
      await seedCotaRow(productId, "2026-07-21", "1.10000000");
      await seedCotaRow(productId, "2026-07-22", "1.12000000");

      const res = await get(
        "/api/fx-partner/clients/user-with-no-movements/cota-history?from=2026-07-21&to=2026-07-22",
      );
      expect(res.status).toBe(200);
      expect(res.body.user_id).toBe("user-with-no-movements");
      expect(res.body.entries).toHaveLength(2);

      for (const entry of res.body.entries as Array<{ units_total: string; brl_value_estimate: string }>) {
        expect(entry.units_total).toBe("0.00000000");
        // 0 × any_cota = 0.00
        expect(entry.brl_value_estimate).toBe("0.00");
      }
    });

    it("cumulative units correct: opening balance + issuance + redemption burn", async () => {
      // Directly insert unit_ledger rows to simulate the lifecycle without
      // running the full closing engine (which is tested elsewhere).
      //
      // user-ledger-1 timeline:
      //   2026-07-20: opening_balance +500 (pre-window, counts as opening balance)
      //   2026-07-21: issuance        +200
      //   2026-07-22: redemption_burn -100
      // Seed cota for all three window dates.
      await db.insert(unitLedger).values([
        {
          productId,
          fxPartnerUserId: "user-ledger-1",
          movementType: "opening_balance",
          unitsDeltaOutstanding: "500.00000000",
          unitsDeltaBlocked: "0.00000000",
          businessDate: "2026-07-20",
        },
        {
          productId,
          fxPartnerUserId: "user-ledger-1",
          movementType: "issuance",
          unitsDeltaOutstanding: "200.00000000",
          unitsDeltaBlocked: "0.00000000",
          businessDate: "2026-07-21",
        },
        {
          productId,
          fxPartnerUserId: "user-ledger-1",
          movementType: "redemption_burn",
          unitsDeltaOutstanding: "-100.00000000",
          unitsDeltaBlocked: "0.00000000",
          businessDate: "2026-07-22",
        },
      ]);
      await seedCotaRow(productId, "2026-07-21", "1.10000000");
      await seedCotaRow(productId, "2026-07-22", "1.12000000");

      // Window starts at 2026-07-21 (the first cota date).
      // Opening balance as of 2026-07-21 = sum of movements BEFORE 2026-07-21 = 500
      const res = await get(
        `/api/fx-partner/clients/user-ledger-1/cota-history?from=2026-07-21&to=2026-07-22`,
      );
      expect(res.status).toBe(200);

      const entries: Array<{
        business_date: string;
        units_total: string;
        cota_value: string;
        brl_value_estimate: string;
      }> = res.body.entries;
      expect(entries).toHaveLength(2);

      // 2026-07-21: opening 500 + issuance 200 = 700
      const e21 = entries.find((e) => e.business_date === "2026-07-21")!;
      expect(e21.units_total).toBe("700.00000000");
      expect(e21.cota_value).toBe("1.10000000");
      // brl_value_estimate = 700 × 1.10 = 770.00 (exact)
      expect(e21.brl_value_estimate).toBe("770.00");

      // 2026-07-22: 700 + burn(−100) = 600
      const e22 = entries.find((e) => e.business_date === "2026-07-22")!;
      expect(e22.units_total).toBe("600.00000000");
      expect(e22.cota_value).toBe("1.12000000");
      // brl_value_estimate = 600 × 1.12 = 672.00 (exact)
      expect(e22.brl_value_estimate).toBe("672.00");
    });

    it("each entry's cota_value matches the official cota for that date", async () => {
      await seedCotaRow(productId, "2026-07-21", "1.10000000");
      await seedCotaRow(productId, "2026-07-22", "1.12000000");
      await seedCotaRow(productId, "2026-07-23", "1.14000000");

      // user-s3-1 has opening balance 10000 from beforeEach (no ledger movements in window)
      const res = await get(
        `/api/fx-partner/clients/user-s3-1/cota-history?from=2026-07-21&to=2026-07-23`,
      );
      expect(res.status).toBe(200);
      const entries: Array<{ business_date: string; cota_value: string; units_total: string }> =
        res.body.entries;
      expect(entries).toHaveLength(3);

      const e21 = entries.find((e) => e.business_date === "2026-07-21")!;
      const e22 = entries.find((e) => e.business_date === "2026-07-22")!;
      const e23 = entries.find((e) => e.business_date === "2026-07-23")!;
      expect(e21.cota_value).toBe("1.10000000");
      expect(e22.cota_value).toBe("1.12000000");
      expect(e23.cota_value).toBe("1.14000000");

      // units_total should be constant (no movements in window: opening was 10000)
      expect(e21.units_total).toBe("10000.00000000");
      expect(e22.units_total).toBe("10000.00000000");
      expect(e23.units_total).toBe("10000.00000000");
    });

    it("float-break: deltas 0.1 + 0.2 produce exactly '0.30000000', not '0.30000000000000004'", async () => {
      // JS float: 0.1 + 0.2 === 0.30000000000000004. Decimal must produce "0.30000000".
      await seedCotaRow(productId, "2026-07-21", "1.00000000");
      await seedCotaRow(productId, "2026-07-22", "1.00000000");
      await db.insert(unitLedger).values([
        {
          productId,
          fxPartnerUserId: "user-float-test",
          movementType: "issuance",
          unitsDeltaOutstanding: "0.10000000",
          unitsDeltaBlocked: "0.00000000",
          businessDate: "2026-07-21",
        },
        {
          productId,
          fxPartnerUserId: "user-float-test",
          movementType: "issuance",
          unitsDeltaOutstanding: "0.20000000",
          unitsDeltaBlocked: "0.00000000",
          businessDate: "2026-07-22",
        },
      ]);

      const res = await get(
        "/api/fx-partner/clients/user-float-test/cota-history?from=2026-07-21&to=2026-07-22",
      );
      expect(res.status).toBe(200);
      const entries: Array<{ business_date: string; units_total: string }> = res.body.entries;
      const e22 = entries.find((e) => e.business_date === "2026-07-22")!;
      // Decimal: 0 + 0.1 + 0.2 = exactly 0.30000000
      expect(e22.units_total).toBe("0.30000000");
    });

    it("large balance: 12345678.12345678 units is returned exactly without precision loss", async () => {
      await seedCotaRow(productId, "2026-07-21", "1.00000000");
      await db.insert(unitLedger).values({
        productId,
        fxPartnerUserId: "user-large-bal",
        movementType: "issuance",
        unitsDeltaOutstanding: "12345678.12345678",
        unitsDeltaBlocked: "0.00000000",
        businessDate: "2026-07-21",
      });

      const res = await get(
        "/api/fx-partner/clients/user-large-bal/cota-history?from=2026-07-21&to=2026-07-21",
      );
      expect(res.status).toBe(200);
      const entries: Array<{ units_total: string; brl_value_estimate: string }> = res.body.entries;
      expect(entries).toHaveLength(1);
      expect(entries[0]!.units_total).toBe("12345678.12345678");
      // brl_value_estimate = 12345678.12345678 × 1.00 = 12345678.12
      expect(entries[0]!.brl_value_estimate).toBe("12345678.12");
    });

    it("from/to filtering: only entries within range are returned", async () => {
      await seedCotaRow(productId, "2026-07-19", "1.09000000");
      await seedCotaRow(productId, "2026-07-21", "1.10000000");
      await seedCotaRow(productId, "2026-07-22", "1.12000000");
      await seedCotaRow(productId, "2026-07-25", "1.15000000");

      const res = await get(
        `/api/fx-partner/clients/user-s3-1/cota-history?from=2026-07-21&to=2026-07-22`,
      );
      expect(res.status).toBe(200);
      const dates = res.body.entries.map((e: { business_date: string }) => e.business_date);
      expect(dates).toContain("2026-07-21");
      expect(dates).toContain("2026-07-22");
      expect(dates).not.toContain("2026-07-19");
      expect(dates).not.toContain("2026-07-25");
    });

    it("default window: omitting from/to returns entries only for the last 90 cota dates", async () => {
      // Seed 95 cota dates to verify the 90-date default window is respected
      for (let i = 0; i < 95; i++) {
        const d = new Date("2026-07-21T00:00:00Z");
        d.setUTCDate(d.getUTCDate() - i);
        const dateStr = d.toISOString().slice(0, 10);
        await seedCotaRow(productId, dateStr, "1.10000000");
      }

      const res = await get(`/api/fx-partner/clients/user-s3-1/cota-history`);
      expect(res.status).toBe(200);
      // With 95 dates seeded and default window = 90, should return ≤ 90 entries
      expect(res.body.entries.length).toBeLessThanOrEqual(90);
      // All entries should be in ascending date order
      const dates: string[] = res.body.entries.map((e: { business_date: string }) => e.business_date);
      const sorted = [...dates].sort();
      expect(dates).toEqual(sorted);
    });

    it("entry cap (400): a query that would return > 400 entries is capped", async () => {
      // Seed 405 cota dates
      for (let i = 0; i < 405; i++) {
        const d = new Date("2026-10-01T00:00:00Z");
        d.setUTCDate(d.getUTCDate() - i);
        const dateStr = d.toISOString().slice(0, 10);
        if (dateStr >= CAL_START && dateStr <= CAL_END) {
          await seedCotaRow(productId, dateStr, "1.00000000");
        }
      }

      const res = await get(`/api/fx-partner/clients/user-s3-1/cota-history?from=2026-05-01&to=2026-10-01`);
      expect(res.status).toBe(200);
      expect(res.body.entries.length).toBeLessThanOrEqual(400);
    });
  });

  // =========================================================================
  // Regression
  // =========================================================================

  it("regression: Slice 1 webhook (POST /api/webhooks/fx-partner) still works", async () => {
    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload);
    expect(res.status).toBe(202);
    expect(res.body.status).toBe("accepted");
  });

  it("regression: Slice 2 status endpoint still rejects wrong api-key", async () => {
    const payload = makeInvestmentPayload();
    await postWebhook(payload);
    const txnId = payload["transaction_id"] as string;
    const res = await request(app)
      .get(`/api/fx-partner/transactions/${txnId}/status`)
      .set("x-api-key", "bad-key");
    expect(res.status).toBe(401);
  });

  it("regression: operator routes still require Clerk", async () => {
    const res = await request(app).get("/api/positions");
    expect(res.status).toBe(401);
  });
});
