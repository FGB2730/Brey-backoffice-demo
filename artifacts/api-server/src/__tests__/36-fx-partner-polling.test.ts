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
} from "@workspace/db";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";

// ---------------------------------------------------------------------------
// 36 — FX Partner polling (Slice 2)
// GET /api/fx-partner/transactions/:transactionId/status
// API-key auth + status derivation for investment and redemption lifecycles.
// ---------------------------------------------------------------------------

const API_KEY = "test-polling-api-key-slice2";
const WEBHOOK_SECRET = "test-fx-partner-webhook-secret-36";
const CAL_START = "2026-06-01";
const CAL_END = "2027-03-31";

let txnSeq = 0;
const nextTxnId = () => `poll-txn-${Date.now()}-${++txnSeq}`;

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

const pollStatus = (txnId: string, opts?: { apiKey?: string | null }) => {
  const req = request(app).get(`/api/fx-partner/transactions/${txnId}/status`);
  if (opts?.apiKey === null) return req;
  return req.set("x-api-key", opts?.apiKey ?? API_KEY);
};

const makeInvestmentPayload = (overrides?: Record<string, unknown>) => ({
  transaction_id: nextTxnId(),
  investment_id: "inv-001",
  user_id: "user-spk-1",
  investment_type: "investment",
  total_fiat_amount: "2000.00",
  token_amount: "999.00000000",
  contribution_date: "2026-07-21",
  ...overrides,
});

const makeClaimPayload = (overrides?: Record<string, unknown>) => ({
  transaction_id: nextTxnId(),
  investment_id: "inv-002",
  user_id: "user-spk-1",
  investment_type: "claim",
  token_amount: "100.00000000",
  total_fiat_amount: "5555.55",
  contribution_date: "2026-07-21",
  ...overrides,
});

// Post via webhook and return the stored fx-partnerEvent row
const createAndFetchEvent = async (payload: Record<string, unknown>) => {
  const res = await postWebhook(payload);
  if (res.status !== 202) throw new Error(`Webhook failed: ${JSON.stringify(res.body)}`);
  const [evt] = await db
    .select()
    .from(fxPartnerEvents)
    .where(
      and(
        eq(fxPartnerEvents.source, "fx-partner"),
        eq(fxPartnerEvents.externalEventId, payload["transaction_id"] as string),
      ),
    )
    .limit(1);
  return evt!;
};

// ---------------------------------------------------------------------------
// State seeders — directly update rows to simulate lifecycle steps
// ---------------------------------------------------------------------------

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

const getRedemptionRequestId = async (eventId: string) => {
  const [rr] = await db
    .select({ id: redemptionRequests.id })
    .from(redemptionRequests)
    .where(eq(redemptionRequests.eventId, eventId))
    .limit(1);
  return rr!.id;
};

const insertPayable = async (productId: string, rrId: string, fxPartnerUserId = "user-spk-1") => {
  const [rp] = await db
    .insert(redemptionPayables)
    .values({
      productId,
      redemptionRequestId: rrId,
      fxPartnerUserId,
      brlAmount: "1800.00",
      createdAtBusinessDate: "2026-07-22",
      status: "open",
    })
    .returning();
  return rp!;
};

const insertPayout = async (
  productId: string,
  redemptionPayableId: string,
  status: "ready_to_send" | "sent_to_fx_partner" | "processing" | "paid" | "reconciled" | "failed" | "cancelled",
  fxPartnerUserId = "user-spk-1",
) => {
  const [up] = await db
    .insert(fxPartnerPayouts)
    .values({
      productId,
      redemptionPayableId,
      fxPartnerUserId,
      brlAmount: "1800.00",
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
let originalPollingKey: string | undefined;
let originalWebhookSecret: string | undefined;

beforeAll(() => {
  originalPollingKey = process.env.FX_PARTNER_POLLING_API_KEY;
  originalWebhookSecret = process.env.FX_PARTNER_WEBHOOK_SECRET;
  process.env.FX_PARTNER_POLLING_API_KEY = API_KEY;
  process.env.FX_PARTNER_WEBHOOK_SECRET = WEBHOOK_SECRET;
});

afterAll(() => {
  if (originalPollingKey === undefined) delete process.env.FX_PARTNER_POLLING_API_KEY;
  else process.env.FX_PARTNER_POLLING_API_KEY = originalPollingKey;

  if (originalWebhookSecret === undefined) delete process.env.FX_PARTNER_WEBHOOK_SECRET;
  else process.env.FX_PARTNER_WEBHOOK_SECRET = originalWebhookSecret;
});

describe("36 — FX Partner polling endpoint", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar(CAL_START, CAL_END);
    const product = await seedProduct();
    productId = product.id;
    await seedOpeningBalance(productId, {
      effectiveBusinessDate: "2026-06-02",
      userPositions: [{ fxPartnerUserId: "user-spk-1", unitsTotal: "50000" }],
    });
  });

  // -------------------------------------------------------------------------
  // Authentication
  // -------------------------------------------------------------------------

  it("valid x-api-key → 200 (or 404 for unknown txn but NOT 401/503)", async () => {
    const res = await pollStatus("nonexistent-txn-id-valid-key");
    // Key is valid; route runs and returns 404 for unknown txn
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
  });

  it("wrong x-api-key → 401 API_KEY_INVALID", async () => {
    const res = await pollStatus("any-txn", { apiKey: "wrong-key" });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("API_KEY_INVALID");
  });

  it("missing x-api-key header → 401 API_KEY_INVALID", async () => {
    const res = await pollStatus("any-txn", { apiKey: null });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("API_KEY_INVALID");
  });

  it("FX_PARTNER_POLLING_API_KEY unset → 503 POLLING_NOT_CONFIGURED", async () => {
    const saved = process.env.FX_PARTNER_POLLING_API_KEY;
    delete process.env.FX_PARTNER_POLLING_API_KEY;
    try {
      const res = await pollStatus("any-txn");
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("POLLING_NOT_CONFIGURED");
    } finally {
      process.env.FX_PARTNER_POLLING_API_KEY = saved;
    }
  });

  it("a Clerk Bearer token in x-api-key is NOT accepted", async () => {
    const fakeClerkToken = "eyJhbGciOiJSUzI1NiJ9.fake.clerk.token";
    const res = await pollStatus("any-txn", { apiKey: fakeClerkToken });
    // Length differs from real key so timingSafeEqual path rejects it
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("API_KEY_INVALID");
  });

  // -------------------------------------------------------------------------
  // Investment status
  // -------------------------------------------------------------------------

  it("investment pre-D+1 closing → pending_cotization", async () => {
    const payload = makeInvestmentPayload();
    const evt = await createAndFetchEvent(payload);

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_cotization");
    expect(res.body.kind).toBe("investment");
    expect(res.body.transaction_id).toBe(payload["transaction_id"]);
    expect(res.body.investment_id).toBe("inv-001");
    expect(res.body.units_issued).toBeNull();
    expect(res.body.cota_used).toBeNull();
    expect(res.body.rejection_reason).toBeNull();
    expect(typeof res.body.created_at).toBe("string");
  });

  it("investment cotized (D+1 closed) → completed with units_issued and cota_used", async () => {
    const payload = makeInvestmentPayload();
    const evt = await createAndFetchEvent(payload);
    await setInvestmentStatus(evt.id, "cotized", {
      cotaUsed: "1.05000000",
      unitsIssued: "1904.76190476",
      cotizationBusinessDate: "2026-07-22",
    });

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("completed");
    expect(res.body.units_issued).toBe("1904.76190476");
    expect(res.body.cota_used).toBe("1.05000000");
    expect(res.body.cotization_date).toBe("2026-07-22");
    expect(res.body.brl_amount_due).toBeNull();
  });

  it("investment rejected → rejected", async () => {
    const payload = makeInvestmentPayload();
    const evt = await createAndFetchEvent(payload);
    await setInvestmentStatus(evt.id, "rejected");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("rejected");
    expect(res.body.units_issued).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Redemption status
  // -------------------------------------------------------------------------

  it("redemption blocked (D+1 not closed) → pending_cotization", async () => {
    const payload = makeClaimPayload();
    await createAndFetchEvent(payload);

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_cotization");
    expect(res.body.kind).toBe("redemption");
    expect(res.body.units_issued).toBeNull();
    expect(res.body.brl_amount_due).toBeNull();
  });

  it("redemption cotized/payable_created, payout not paid/reconciled → pending_payment", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "payable_created", {
      cotaUsed: "1.05000000",
      brlAmountDue: "1800.00",
      cotizationBusinessDate: "2026-07-22",
      paymentBusinessDate: "2026-07-23",
    });
    const rrId = await getRedemptionRequestId(evt.id);
    const rp = await insertPayable(productId, rrId);
    await insertPayout(productId, rp.id, "ready_to_send");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_payment");
    expect(res.body.brl_amount_due).toBe("1800.00");
    expect(res.body.cota_used).toBe("1.05000000");
  });

  it("redemption payout sent_to_fx_partner → pending_payment", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "payable_created", {
      cotizationBusinessDate: "2026-07-22",
      paymentBusinessDate: "2026-07-23",
    });
    const rrId = await getRedemptionRequestId(evt.id);
    const rp = await insertPayable(productId, rrId);
    await insertPayout(productId, rp.id, "sent_to_fx_partner");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_payment");
  });

  it("redemption payout processing → pending_payment", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "payable_created", {
      cotizationBusinessDate: "2026-07-22",
      paymentBusinessDate: "2026-07-23",
    });
    const rrId = await getRedemptionRequestId(evt.id);
    const rp = await insertPayable(productId, rrId);
    await insertPayout(productId, rp.id, "processing");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_payment");
  });

  it("redemption payout paid → paid", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "payable_created", {
      cotizationBusinessDate: "2026-07-22",
      paymentBusinessDate: "2026-07-23",
    });
    const rrId = await getRedemptionRequestId(evt.id);
    const rp = await insertPayable(productId, rrId);
    await insertPayout(productId, rp.id, "paid");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("paid");
  });

  it("redemption payout reconciled → paid", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "payable_created", {
      cotizationBusinessDate: "2026-07-22",
      paymentBusinessDate: "2026-07-23",
    });
    const rrId = await getRedemptionRequestId(evt.id);
    const rp = await insertPayable(productId, rrId);
    await insertPayout(productId, rp.id, "reconciled");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("paid");
  });

  it("payable_created alone (no payout row) never returns paid → pending_payment", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "payable_created", {
      cotizationBusinessDate: "2026-07-22",
      paymentBusinessDate: "2026-07-23",
    });
    // Deliberately insert no payout row

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_payment");
    expect(res.body.status).not.toBe("paid");
  });

  it("redemption cancelled → rejected", async () => {
    const payload = makeClaimPayload();
    const evt = await createAndFetchEvent(payload);
    await setRedemptionStatus(evt.id, "cancelled");

    const res = await pollStatus(payload["transaction_id"] as string);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("rejected");
    expect(res.body.kind).toBe("redemption");
  });

  // -------------------------------------------------------------------------
  // Not found
  // -------------------------------------------------------------------------

  it("unknown transaction_id → 404 not_found", async () => {
    const res = await pollStatus("no-such-txn-xyz");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
  });

  // -------------------------------------------------------------------------
  // Regression: operator routes still require Clerk
  // -------------------------------------------------------------------------

  it("regression: GET /api/positions still requires Clerk (401 without auth token)", async () => {
    const res = await request(app).get("/api/positions");
    expect(res.status).toBe(401);
  });
});
