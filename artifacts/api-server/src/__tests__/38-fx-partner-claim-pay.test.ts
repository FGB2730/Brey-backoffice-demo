// Slice 4 — Outbound FX Partner claim/pay: safety switch, fail-closed auth,
// envelope parsing, bounded retry, and the hard guard that fetching a PIX
// never advances a payout while transitionPayout() remains the only path
// to paid.
import { describe, it, expect, beforeEach, beforeAll, afterEach } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import {
  db,
  navSnapshots,
  cotaHistory,
  unitLedger,
  redemptionPayables,
  fxPartnerPayouts,
  cashAccounts,
} from "@workspace/db";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";
import { registerEvent } from "../services/events";
import { runAndPersistClosing } from "../services/closing";
import {
  fxPartnerClaimPay,
  setFxPartnerFetchForTests,
  resolveFxPartnerPayoutMode,
  FxPartnerClaimPayError,
} from "../services/fxPartnerClaimPay";

installTestAuthResolver();

// ---------------------------------------------------------------------------
// Fetch spy — every test starts with zero outbound calls recorded. Installing
// a throwing spy in off-mode tests proves no HTTP request can reach FX Partner.
let fetchCalls: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> = [];

const installSpy = (
  responder?: (call: { url: string; body: string }) => { status: number; body: unknown } | "network-error",
) => {
  fetchCalls = [];
  setFxPartnerFetchForTests(async (url, init) => {
    fetchCalls.push({ url, init });
    if (!responder) throw new Error("unexpected outbound call");
    const r = responder({ url, body: init.body });
    if (r === "network-error") throw new Error("ECONNREFUSED (simulated)");
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  });
};

const POLLING_KEY = "test-polling-key-slice4";
const ENV_KEYS = [
  "FX_PARTNER_PAYOUT_MODE",
  "FX_PARTNER_API_KEY",
  "FX_PARTNER_API_BASE_URL",
  "FX_PARTNER_POLLING_API_KEY",
] as const;
const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.FX_PARTNER_POLLING_API_KEY = POLLING_KEY;
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  process.env.FX_PARTNER_POLLING_API_KEY = POLLING_KEY;
  setFxPartnerFetchForTests(null);
});

const setMode = (mode?: string, key?: string, baseUrl = "https://fx-partner.example.test") => {
  if (mode === undefined) delete process.env.FX_PARTNER_PAYOUT_MODE;
  else process.env.FX_PARTNER_PAYOUT_MODE = mode;
  if (key === undefined) delete process.env.FX_PARTNER_API_KEY;
  else process.env.FX_PARTNER_API_KEY = key;
  process.env.FX_PARTNER_API_BASE_URL = baseUrl;
};

const OK_ENVELOPE = {
  status: true,
  statusCode: 1,
  data: {
    pixCode: "00020126BR.GOV.BCB.PIX-REAL-CODE",
    pixQrCode: "data:image/png;base64,QUJD",
    amount: "150.00",
    finalCryptoAmount: "149.10",
    currency: "BRL",
  },
};

const REAL_OK_ENVELOPE = {
  status: true,
  statusCode: 200,
  description: "",
  data: {
    pixCode: "00020126BR.GOV.BCB.PIX-DEMO-FX-CODE",
    pixQrCode: "data:image/png;base64,UkVBTFNQRUNL",
    amount: 1048.30,
    finalCryptoAmount: 203.66,
    currency: "BRL",
  },
};

// ---------------------------------------------------------------------------
// Scenario: one redemption cotized at closing → one payable + one seeded
// payout (ready_to_send). transaction_id is the fx-partner externalEventId.
async function seedSceneWithPayout() {
  const product = await seedProduct();
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-02",
    openingUnitsOutstanding: "1000",
    openingPostBatchEconomicNav: "1000.00",
    cashAmount: "1000.00",
    userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
  });
  // source "fx-partner" so the Slice 2 status endpoint (which filters on
  // source="fx-partner") can resolve this transaction.
  await registerEvent({
    productId: product.id,
    kind: "redemption",
    externalEventId: "txn-claim-1",
    fxPartnerUserId: "u-1",
    units: "100",
    receivedAtUtc: "2025-01-03T15:00:00Z",
    source: "fx-partner",
  });
  await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-06" });
  const [payable] = await db
    .select()
    .from(redemptionPayables)
    .where(eq(redemptionPayables.productId, product.id))
    .limit(1);
  const [payout] = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.productId, product.id))
    .limit(1);
  const [account] = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, product.id))
    .limit(1);
  if (!payable || !payout || !account) throw new Error("seed scene incomplete");
  return { product, payable, payout, account };
}

async function snapshotInvariants(productId: string) {
  const snaps = await db.select().from(navSnapshots).where(eq(navSnapshots.productId, productId));
  const cota = await db.select().from(cotaHistory).where(eq(cotaHistory.productId, productId));
  const ledger = await db.select().from(unitLedger).where(eq(unitLedger.productId, productId));
  return JSON.stringify({ snaps, cota, ledger });
}

let admin: SeededOperator;
let viewer: SeededOperator;

describe("38 — Slice 4: FX Partner claim/pay outbound + PIX operator flow", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
    viewer = await seedOperator({ role: "viewer" });
  });

  // ------------------------- mode resolution -------------------------------
  describe("FX_PARTNER_PAYOUT_MODE resolution", () => {
    it("unset → off", () => {
      setMode(undefined);
      expect(resolveFxPartnerPayoutMode()).toBe("off");
    });
    it("garbage values → off", () => {
      for (const v of ["prod", "ON", "true", "1", "LIVE!", "  ", "offf"]) {
        setMode(v);
        expect(resolveFxPartnerPayoutMode()).toBe("off");
      }
    });
    it("dev / live respected (case-insensitive, trimmed)", () => {
      setMode(" dev ");
      expect(resolveFxPartnerPayoutMode()).toBe("dev");
      setMode("LIVE");
      expect(resolveFxPartnerPayoutMode()).toBe("live");
    });
  });

  // ------------------------- off-mode short-circuit ------------------------
  describe("mode=off (default)", () => {
    it("service returns simulated PIX and makes ZERO outbound calls", async () => {
      setMode(undefined, "some-key");
      installSpy(); // throws if any call happens
      const pix = await fxPartnerClaimPay("txn-x", "1372.02");
      expect(pix.simulated).toBe(true);
      expect(pix.mode).toBe("off");
      expect(pix.pixCode).toContain("SIMULATED");
      expect(fetchCalls.length).toBe(0);
    });

    it("operator route returns simulated PIX (simulated: true), zero HTTP calls, payout untouched", async () => {
      setMode(undefined);
      installSpy();
      const { payout } = await seedSceneWithPayout();
      const res = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
        .set(admin.authHeader);
      expect(res.status).toBe(200);
      expect(res.body.pix.simulated).toBe(true);
      expect(res.body.transactionId).toBe("txn-claim-1");
      expect(res.body.validitySeconds).toBe(300);
      expect(fetchCalls.length).toBe(0);
      // Hard guard: fetching PIX never advances the payout.
      const [after] = await db
        .select()
        .from(fxPartnerPayouts)
        .where(eq(fxPartnerPayouts.id, payout.id));
      expect(after!.status).toBe("ready_to_send");
    });

    it("garbage FX_PARTNER_PAYOUT_MODE value behaves exactly as off", async () => {
      setMode("banana", "some-key");
      installSpy();
      const pix = await fxPartnerClaimPay("txn-y", "1372.02");
      expect(pix.simulated).toBe(true);
      expect(fetchCalls.length).toBe(0);
    });
  });

  // ------------------------- amount validation -----------------------------
  describe("payable amount validation", () => {
    it("missing, empty, non-numeric, zero and negative values fail closed before HTTP", async () => {
      setMode("dev", "k-123");
      for (const amount of [undefined, "", "not-a-number", "0", "-1.00"]) {
        installSpy();
        await expect(
          fxPartnerClaimPay("txn-invalid-amount", amount as unknown as string),
        ).rejects.toMatchObject({
          code: "fx_partner_amount_invalid",
          httpStatus: 500,
        });
        expect(fetchCalls.length).toBe(0);
      }
    });
  });

  // ------------------------- fail closed ------------------------------------
  describe("dev/live without API key → fail closed", () => {
    it("dev + no key: throws, zero outbound calls", async () => {
      setMode("dev", undefined);
      installSpy();
      await expect(fxPartnerClaimPay("txn-z", "1372.02")).rejects.toMatchObject({
        code: "fx_partner_api_key_missing",
      });
      expect(fetchCalls.length).toBe(0);
    });
    it("live + empty key: throws, zero outbound calls", async () => {
      setMode("live", "   ");
      installSpy();
      await expect(fxPartnerClaimPay("txn-z", "1372.02")).rejects.toMatchObject({
        code: "fx_partner_api_key_missing",
      });
      expect(fetchCalls.length).toBe(0);
    });
    it("dev + key but no base URL: fails closed too", async () => {
      setMode("dev", "k-123", "");
      delete process.env.FX_PARTNER_API_BASE_URL;
      installSpy();
      await expect(fxPartnerClaimPay("txn-z", "1372.02")).rejects.toMatchObject({
        code: "fx_partner_base_url_missing",
      });
      expect(fetchCalls.length).toBe(0);
    });
  });

  // ------------------------- envelope parsing -------------------------------
  describe("envelope parsing (mode=dev, mocked HTTP)", () => {
    it("real success envelope (status:true, statusCode:200) → numeric PIX fields mapped as strings", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({ status: 200, body: REAL_OK_ENVELOPE }));
      const pix = await fxPartnerClaimPay("txn-real-ok", "1048.30");
      expect(pix.simulated).toBe(false);
      expect(pix.mode).toBe("dev");
      expect(pix.pixCode).toBe(REAL_OK_ENVELOPE.data.pixCode);
      expect(pix.pixQrCode).toBe(REAL_OK_ENVELOPE.data.pixQrCode);
      expect(pix.amount).toBe("1048.3");
      expect(pix.finalCryptoAmount).toBe("203.66");
      expect(pix.currency).toBe("BRL");
      expect(fetchCalls.length).toBe(1);
    });

    it("success envelope (status:true, statusCode:1) → PIX fields mapped from data", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({ status: 200, body: OK_ENVELOPE }));
      const pix = await fxPartnerClaimPay("txn-ok", "1372.02");
      expect(pix.simulated).toBe(false);
      expect(pix.mode).toBe("dev");
      expect(pix.pixCode).toBe(OK_ENVELOPE.data.pixCode);
      expect(pix.pixQrCode).toBe(OK_ENVELOPE.data.pixQrCode);
      expect(pix.amount).toBe("150.00");
      expect(pix.finalCryptoAmount).toBe("149.10");
      expect(pix.currency).toBe("BRL");
      // Request contract: camelCase body, x-api-key header, exact path.
      expect(fetchCalls.length).toBe(1);
      const call = fetchCalls[0]!;
      expect(call.url).toBe("https://fx-partner.example.test/api/investment/claim/pay");
      expect(call.init.body).toContain('"amount":1372.02');
      expect(call.init.body).not.toContain('"amount":"1372.02"');
      expect(JSON.parse(call.init.body)).toEqual({
        transactionId: "txn-ok",
        amount: 1372.02,
      });
      expect(call.init.headers["x-api-key"]).toBe("k-123");
    });

    it("failure envelope (status:false) → description surfaced, NO retry", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({
        status: 200,
        body: { status: false, statusCode: 0, description: "Transação não elegível" },
      }));
      await expect(fxPartnerClaimPay("txn-rej", "1372.02")).rejects.toMatchObject({
        code: "fx_partner_rejected",
        message: "Transação não elegível",
        httpStatus: 422,
      });
      expect(fetchCalls.length).toBe(1); // business rejection is never retried
    });

    it("status:true without pixCode → fx_partner_malformed_response", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({
        status: 200,
        body: {
          status: true,
          statusCode: 200,
          description: "",
          data: {
            pixQrCode: "data:image/png;base64,QUJD",
            amount: 1048.30,
            finalCryptoAmount: 203.66,
            currency: "BRL",
          },
        },
      }));
      await expect(fxPartnerClaimPay("txn-missing-pix-code", "1048.30")).rejects.toMatchObject({
        code: "fx_partner_malformed_response",
        httpStatus: 502,
      });
      expect(fetchCalls.length).toBe(1);
    });

    it("failure envelope via route → error surfaced and payout NOT transitioned", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({
        status: 200,
        body: { status: false, statusCode: 0, description: "Saldo insuficiente no FX Partner" },
      }));
      const { payout } = await seedSceneWithPayout();
      const res = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
        .set(admin.authHeader);
      expect(res.status).toBe(422);
      expect(res.body.message).toBe("Saldo insuficiente no FX Partner");
      const [after] = await db
        .select()
        .from(fxPartnerPayouts)
        .where(eq(fxPartnerPayouts.id, payout.id));
      expect(after!.status).toBe("ready_to_send");
    });

    it("claim-pix uses redemption_payables.brl_amount and ignores request body amount", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({ status: 200, body: OK_ENVELOPE }));
      const { payout, payable } = await seedSceneWithPayout();
      await db
        .update(redemptionPayables)
        .set({ brlAmount: "1372.02" })
        .where(eq(redemptionPayables.id, payable.id));

      const res = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
        .set(admin.authHeader)
        .send({ amount: 999999.99 });

      expect(res.status).toBe(200);
      expect(fetchCalls.length).toBe(1);
      expect(JSON.parse(fetchCalls[0]!.init.body)).toEqual({
        transactionId: "txn-claim-1",
        amount: 1372.02,
      });
    });
  });

  // ------------------------- retry policy ----------------------------------
  describe("retry policy", () => {
    it("network error → exactly one bounded retry, then error", async () => {
      setMode("dev", "k-123");
      installSpy(() => "network-error");
      await expect(fxPartnerClaimPay("txn-net", "1372.02")).rejects.toMatchObject({
        code: "fx_partner_network_error",
      });
      expect(fetchCalls.length).toBe(2); // original + 1 retry, no more
    });

    it("5xx → exactly one bounded retry, then error", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({ status: 503, body: {} }));
      await expect(fxPartnerClaimPay("txn-5xx", "1372.02")).rejects.toMatchObject({
        code: "fx_partner_server_error",
      });
      expect(fetchCalls.length).toBe(2);
    });

    it("5xx then success on retry → returns PIX", async () => {
      setMode("dev", "k-123");
      let n = 0;
      installSpy(() => (++n === 1 ? { status: 502, body: {} } : { status: 200, body: OK_ENVELOPE }));
      const pix = await fxPartnerClaimPay("txn-recover", "1372.02");
      expect(pix.pixCode).toBe(OK_ENVELOPE.data.pixCode);
      expect(fetchCalls.length).toBe(2);
    });

    it("4xx (non-envelope) → no retry", async () => {
      setMode("dev", "k-123");
      installSpy(() => ({ status: 400, body: { status: false, description: "bad request" } }));
      await expect(
        fxPartnerClaimPay("txn-400", "1372.02"),
      ).rejects.toBeInstanceOf(FxPartnerClaimPayError);
      expect(fetchCalls.length).toBe(1);
    });
  });

  // ------------------------- route guards ----------------------------------
  describe("route guards", () => {
    it("non-admin → 403 on claim-pix; unauthenticated → 401", async () => {
      setMode(undefined);
      installSpy();
      const { payout } = await seedSceneWithPayout();
      const asViewer = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
        .set(viewer.authHeader);
      expect(asViewer.status).toBe(403);
      const anon = await request(app).post(
        `/api/fx-partner-payouts/${payout.id}/claim-pix`,
      );
      expect(anon.status).toBe(401);
      expect(fetchCalls.length).toBe(0);
    });

    it("non-admin → 403 on the confirm (transition) action too", async () => {
      const { payout, account } = await seedSceneWithPayout();
      const res = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/transition`)
        .set(viewer.authHeader)
        .send({
          toStatus: "paid",
          clientSubmissionId: "cs-viewer",
          cashAccountId: account.id,
        });
      expect(res.status).toBe(403);
    });

    it("unknown payout → 404; paid payout → 409 payout_not_payable", async () => {
      setMode(undefined);
      installSpy();
      const { payout, account } = await seedSceneWithPayout();
      const missing = await request(app)
        .post(`/api/fx-partner-payouts/00000000-0000-4000-8000-000000000000/claim-pix`)
        .set(admin.authHeader);
      expect(missing.status).toBe(404);

      // Walk the payout to paid via the EXISTING machinery, then claim-pix → 409.
      for (const step of [
        { toStatus: "sent_to_fx_partner", externalRef: "UP-1" },
        { toStatus: "processing" },
        { toStatus: "paid", cashAccountId: account.id },
      ]) {
        const r = await request(app)
          .post(`/api/fx-partner-payouts/${payout.id}/transition`)
          .set(admin.authHeader)
          .send({ ...step, clientSubmissionId: `cs-${step.toStatus}` });
        expect(r.status).toBe(201);
      }
      const res = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
        .set(admin.authHeader);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("payout_not_payable");
    });

    it("cancelled payable → 409 payable_not_payable, zero outbound calls, payout unchanged", async () => {
      setMode("dev", "k-123"); // even armed, the guard must block before HTTP
      installSpy();
      const { payout, payable } = await seedSceneWithPayout();
      await db
        .update(redemptionPayables)
        .set({ status: "cancelled" })
        .where(eq(redemptionPayables.id, payable.id));
      const res = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
        .set(admin.authHeader);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("payable_not_payable");
      expect(fetchCalls.length).toBe(0);
      const [after] = await db
        .select()
        .from(fxPartnerPayouts)
        .where(eq(fxPartnerPayouts.id, payout.id));
      expect(after!.status).toBe("ready_to_send");
    });
  });

  // ------------------- end-to-end: PIX fetch → confirm → paid ---------------
  describe("end-to-end confirm flow (reuses existing transitionPayout only)", () => {
    it("fetching PIX does not advance; confirm via transition is idempotent and flips FX Partner status to paid", async () => {
      setMode(undefined);
      installSpy();
      const { product, payout, account } = await seedSceneWithPayout();
      const invariantsBefore = await snapshotInvariants(product.id);

      // 1. Fetch PIX (twice — "Gerar novo PIX") — payout must stay put.
      for (let i = 0; i < 2; i++) {
        const r = await request(app)
          .post(`/api/fx-partner-payouts/${payout.id}/claim-pix`)
          .set(admin.authHeader);
        expect(r.status).toBe(200);
        expect(r.body.pix.simulated).toBe(true);
      }
      let [row] = await db
        .select()
        .from(fxPartnerPayouts)
        .where(eq(fxPartnerPayouts.id, payout.id));
      expect(row!.status).toBe("ready_to_send");

      // 2. FX Partner status endpoint does NOT say paid yet.
      const statusBefore = await request(app)
        .get(`/api/fx-partner/transactions/txn-claim-1/status`)
        .set("x-api-key", POLLING_KEY);
      expect(statusBefore.status).toBe(200);
      expect(statusBefore.body.status).not.toBe("paid");

      // 3. Confirm via the EXISTING transition machinery (walk to paid).
      for (const step of [
        { toStatus: "sent_to_fx_partner", externalRef: "PIX-MANUAL" },
        { toStatus: "processing" },
        { toStatus: "paid", cashAccountId: account.id, bankRef: "E2E-PIX-REF" },
      ]) {
        const r = await request(app)
          .post(`/api/fx-partner-payouts/${payout.id}/transition`)
          .set(admin.authHeader)
          .send({ ...step, clientSubmissionId: `e2e-${step.toStatus}` });
        expect(r.status).toBe(201);
      }
      [row] = await db
        .select()
        .from(fxPartnerPayouts)
        .where(eq(fxPartnerPayouts.id, payout.id));
      expect(row!.status).toBe("paid");

      // 4. Idempotency: repeating the same paid confirm is a duplicate no-op.
      const dup = await request(app)
        .post(`/api/fx-partner-payouts/${payout.id}/transition`)
        .set(admin.authHeader)
        .send({
          toStatus: "paid",
          cashAccountId: account.id,
          bankRef: "E2E-PIX-REF",
          clientSubmissionId: "e2e-paid",
        });
      expect(dup.status).toBe(200);
      expect(dup.body.duplicate).toBe(true);

      // 5. NOW the FX Partner status endpoint reports paid (Slice 2 rules).
      const statusAfter = await request(app)
        .get(`/api/fx-partner/transactions/txn-claim-1/status`)
        .set("x-api-key", POLLING_KEY);
      expect(statusAfter.status).toBe(200);
      expect(statusAfter.body.status).toBe("paid");

      // 6. Payout invariance: cota/NAV/unit ledger untouched by the whole flow.
      const invariantsAfter = await snapshotInvariants(product.id);
      expect(invariantsAfter).toBe(invariantsBefore);
    });
  });
});
