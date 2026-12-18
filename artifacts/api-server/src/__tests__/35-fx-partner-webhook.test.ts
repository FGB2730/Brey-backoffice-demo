import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import request from "supertest";
import pino from "pino";
import { and, eq, sql } from "drizzle-orm";
import { db, fxPartnerEvents, dailyClosings } from "@workspace/db";
import app from "../app";
import { logger } from "../lib/logger";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";

// ---------------------------------------------------------------------------
// 35 — Inbound FX Partner webhook (Slice 1)
// HMAC auth, payload mapping, source-of-truth amounts, idempotency,
// PII allowlist, and Clerk regression on the operator route.
// ---------------------------------------------------------------------------

const SECRET = "test-fx-partner-webhook-secret";
const CAL_START = "2026-06-01";
const CAL_END = "2027-03-31";

const PII_FIELDS = {
  cpf: "000.000.000-00",
  passport: "XP9988776",
  full_name: "Maria Aparecida Souza",
  birth_date: "1985-03-12",
  phone: "+55 11 91234-5678",
  address_line1: "Rua das Laranjeiras 123",
  address_line2: "Apto 45",
  city: "São Paulo",
  state: "SP",
  postal_code: "01310-100",
  country: "BR",
};

const PII_VALUES = Object.values(PII_FIELDS);

let txnSeq = 0;
const nextTxnId = () => `spk-txn-${Date.now()}-${++txnSeq}`;

const makeInvestmentPayload = (overrides?: Record<string, unknown>) => ({
  transaction_id: nextTxnId(),
  investment_id: "inv-group-1",
  user_id: "user-1",
  investment_type: "investment",
  total_fiat_amount: "1500.00",
  token_amount: "999.99999999", // must be DROPPED for investments
  contribution_date: "2026-07-21",
  ...PII_FIELDS,
  ...overrides,
});

const makeClaimPayload = (overrides?: Record<string, unknown>) => ({
  transaction_id: nextTxnId(),
  investment_id: "inv-group-2",
  user_id: "user-1",
  investment_type: "claim",
  token_amount: "100.00000000",
  total_fiat_amount: "5555.55", // must be DROPPED for claims
  contribution_date: "2026-07-21",
  ...PII_FIELDS,
  ...overrides,
});

const sign = (body: string, secret = SECRET) =>
  crypto.createHmac("sha256", secret).update(Buffer.from(body, "utf8")).digest("hex");

const postWebhook = (
  payload: unknown,
  opts?: { secret?: string; signature?: string; timestamp?: string | number },
) => {
  const body = JSON.stringify(payload);
  const ts = opts?.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = opts?.signature ?? sign(body, opts?.secret ?? SECRET);
  return request(app)
    .post("/api/webhooks/fx-partner")
    .set("content-type", "application/json")
    .set("x-fx-partner-signature", signature)
    .set("x-fx-partner-timestamp", String(ts))
    .send(body);
};

const getStoredEvent = async (productId: string, transactionId: string) => {
  const [row] = await db
    .select()
    .from(fxPartnerEvents)
    .where(
      and(
        eq(fxPartnerEvents.productId, productId),
        eq(fxPartnerEvents.source, "fx-partner"),
        eq(fxPartnerEvents.externalEventId, transactionId),
      ),
    )
    .limit(1);
  return row;
};

let productId: string;
let originalSecret: string | undefined;

beforeAll(() => {
  originalSecret = process.env.FX_PARTNER_WEBHOOK_SECRET;
  process.env.FX_PARTNER_WEBHOOK_SECRET = SECRET;
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.FX_PARTNER_WEBHOOK_SECRET;
  else process.env.FX_PARTNER_WEBHOOK_SECRET = originalSecret;
});

describe("35 — FX Partner inbound webhook", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar(CAL_START, CAL_END);
    const product = await seedProduct();
    productId = product.id;
    await seedOpeningBalance(productId, {
      effectiveBusinessDate: "2026-06-02",
      userPositions: [{ fxPartnerUserId: "user-1", unitsTotal: "10000" }],
    });
  });

  it("valid HMAC + novel transaction_id → 202 with ACK; stored with source=fx-partner, externalEventId=transactionId", async () => {
    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload);
    expect(res.status).toBe(202);
    expect(res.body.status).toBe("accepted");
    expect(res.body.transaction_id).toBe(payload.transaction_id);
    expect(res.body.cotization_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.payment_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.payment_date > res.body.cotization_date).toBe(true);

    const evt = await getStoredEvent(productId, payload.transaction_id);
    expect(evt).toBeTruthy();
    expect(evt!.source).toBe("fx-partner");
    expect(evt!.externalEventId).toBe(payload.transaction_id);
    expect(evt!.transactionId).toBe(payload.transaction_id);
    expect(evt!.kind).toBe("investment");
    expect(evt!.fxPartnerUserId).toBe("user-1");
  });

  it("investment: brlAmount = total_fiat_amount, units null (token_amount dropped)", async () => {
    const payload = makeInvestmentPayload({ total_fiat_amount: "2500.00" });
    const res = await postWebhook(payload);
    expect(res.status).toBe(202);
    const evt = await getStoredEvent(productId, payload.transaction_id);
    expect(evt!.brlAmount).toBe("2500.00");
    expect(evt!.units).toBeNull();
  });

  it("claim: units = token_amount, brlAmount null (total_fiat_amount dropped)", async () => {
    const payload = makeClaimPayload({ token_amount: "250.00000000" });
    const res = await postWebhook(payload);
    expect(res.status).toBe(202);
    const evt = await getStoredEvent(productId, payload.transaction_id);
    expect(evt!.kind).toBe("redemption");
    expect(evt!.units).toBe("250.00000000");
    expect(evt!.brlAmount).toBeNull();
  });

  it("retry with same transaction_id → 202 idempotent, same ACK, no duplicate row", async () => {
    const payload = makeInvestmentPayload();
    const first = await postWebhook(payload);
    expect(first.status).toBe(202);

    const retry = await postWebhook(payload);
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual(first.body);

    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, productId),
          eq(fxPartnerEvents.externalEventId, payload.transaction_id),
        ),
      );
    expect(count!.n).toBe(1);
  });

  it("invalid HMAC → 401 HMAC_INVALID; nothing stored", async () => {
    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload, { signature: sign(JSON.stringify(payload), "wrong-secret") });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("HMAC_INVALID");
    expect(await getStoredEvent(productId, payload.transaction_id)).toBeUndefined();
  });

  it("missing signature header → 401 HMAC_INVALID", async () => {
    const body = JSON.stringify(makeInvestmentPayload());
    const res = await request(app)
      .post("/api/webhooks/fx-partner")
      .set("content-type", "application/json")
      .set("x-fx-partner-timestamp", String(Math.floor(Date.now() / 1000)))
      .send(body);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("HMAC_INVALID");
  });

  it("timestamp older than 5 minutes → 401 TIMESTAMP_EXPIRED", async () => {
    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload, {
      timestamp: Math.floor(Date.now() / 1000) - 6 * 60,
    });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TIMESTAMP_EXPIRED");
  });

  it("missing/invalid timestamp header → 401 TIMESTAMP_EXPIRED", async () => {
    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload, { timestamp: "not-a-number" });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TIMESTAMP_EXPIRED");
  });

  it("missing required field → 400 INVALID_PAYLOAD", async () => {
    const payload = makeInvestmentPayload();
    delete (payload as Record<string, unknown>).user_id;
    const res = await postWebhook(payload);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
  });

  it("investment without total_fiat_amount → 400 INVALID_PAYLOAD", async () => {
    const payload = makeInvestmentPayload();
    delete (payload as Record<string, unknown>).total_fiat_amount;
    const res = await postWebhook(payload);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
  });

  it("unknown investment_type → 400 UNKNOWN_INVESTMENT_TYPE", async () => {
    const payload = makeInvestmentPayload({ investment_type: "dividend" });
    const res = await postWebhook(payload);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("UNKNOWN_INVESTMENT_TYPE");
  });

  it("malformed JSON body (valid HMAC) → 400 INVALID_PAYLOAD", async () => {
    const body = "{not json";
    const res = await request(app)
      .post("/api/webhooks/fx-partner")
      .set("content-type", "application/json")
      .set("x-fx-partner-signature", sign(body))
      .set("x-fx-partner-timestamp", String(Math.floor(Date.now() / 1000)))
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
  });

  it("claim exceeding available units → 422 INSUFFICIENT_UNITS", async () => {
    const payload = makeClaimPayload({ token_amount: "99999.00000000" });
    const res = await postWebhook(payload);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("INSUFFICIENT_UNITS");
  });

  it("claim for unknown user → 422 USER_NOT_FOUND", async () => {
    const payload = makeClaimPayload({ user_id: "ghost-user" });
    const res = await postWebhook(payload);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("USER_NOT_FOUND");
  });

  it("rawPayload contains ONLY the 7 allowlisted keys — all PII absent", async () => {
    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload);
    expect(res.status).toBe(202);
    const evt = await getStoredEvent(productId, payload.transaction_id);
    const raw = evt!.rawPayload as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(
      [
        "contribution_date",
        "investment_id",
        "investment_type",
        "token_amount",
        "total_fiat_amount",
        "transaction_id",
        "user_id",
      ].sort(),
    );
    for (const key of Object.keys(PII_FIELDS)) {
      expect(raw).not.toHaveProperty(key);
    }
    const serialized = JSON.stringify(raw);
    for (const v of PII_VALUES) {
      expect(serialized).not.toContain(v);
    }
  });

  it("no PII in logs — success and error requests never log dropped fields", async () => {
    const captured: string[] = [];
    const stream = (logger as unknown as Record<symbol, { write: (s: string) => void }>)[
      pino.symbols.streamSym as unknown as symbol
    ];
    const spy = vi.spyOn(stream, "write").mockImplementation((chunk: string) => {
      captured.push(String(chunk));
      return true as unknown as void;
    });
    try {
      // Success path.
      const ok = await postWebhook(makeInvestmentPayload());
      expect(ok.status).toBe(202);
      // Error path (forces the catch/logging branch candidates).
      const bad = await postWebhook(makeClaimPayload({ user_id: "ghost-user" }));
      expect(bad.status).toBe(422);
    } finally {
      spy.mockRestore();
    }
    const allLogs = captured.join("\n");
    for (const v of PII_VALUES) {
      expect(allLogs).not.toContain(v);
    }
  });

  it("late event (cotization date already closed) → 202 routed to operational exception, no financial rows", async () => {
    // Close a frontier date far ahead of today's D+1 so the incoming event's
    // cotization date is already inside the closed period.
    await db.insert(dailyClosings).values({
      productId,
      businessDate: "2027-03-01",
      status: "closed",
      closedBy: "test",
      closedAt: new Date(),
    });

    const payload = makeInvestmentPayload();
    const res = await postWebhook(payload);
    expect(res.status).toBe(202);
    expect(res.body.status).toBe("routed_to_operational_exception");
    expect(res.body.transaction_id).toBe(payload.transaction_id);
    expect(res.body.exception_id).toBeTruthy();

    // No fx_partner_event was written — the exception path replaces registration.
    expect(await getStoredEvent(productId, payload.transaction_id)).toBeUndefined();

    // Retry hits createOrReturnException idempotently — same exception id.
    const retry = await postWebhook(payload);
    expect(retry.status).toBe(202);
    expect(retry.body.exception_id).toBe(res.body.exception_id);
  });

  it("regression: POST /api/events still requires operator identity (401)", async () => {
    const res = await request(app)
      .post("/api/events")
      .send({
        productId,
        kind: "investment",
        externalEventId: "regression-check",
        fxPartnerUserId: "user-1",
        brlAmount: "10.00",
        receivedAtUtc: new Date().toISOString(),
      });
    expect(res.status).toBe(401);
  });

  it("webhook unconfigured (secret unset) → 503, fail closed", async () => {
    const saved = process.env.FX_PARTNER_WEBHOOK_SECRET;
    delete process.env.FX_PARTNER_WEBHOOK_SECRET;
    try {
      const res = await postWebhook(makeInvestmentPayload());
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("WEBHOOK_NOT_CONFIGURED");
    } finally {
      process.env.FX_PARTNER_WEBHOOK_SECRET = saved;
    }
  });
});
