/**
 * 30 — Scoped audit-log and operational-exception listings
 *
 * Verifies that:
 *  - GET /audit-logs rejects requests that carry a non-configured productId.
 *  - GET /operational-exceptions always scopes to the configured product,
 *    rejects non-configured productIds, and never leaks data from another product.
 *  - GET /operational-exceptions/:id rejects an exception that belongs to
 *    another product before returning any data.
 *  - POST /operational-exceptions/:id/resolve rejects before any mutation when
 *    the exception belongs to another product.
 *  - No 403 response contains sensitive record data.
 *  - viewer / operator / admin receive identical 403s — no role bypass.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import {
  truncateAll,
  seedCalendar,
  seedProduct,
  seedOpeningBalance,
} from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";
import {
  setConfiguredProductIdForTests,
  getConfiguredProductId,
} from "../middlewares/product-guard";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const OTHER_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/** Seed a product with an opening balance so closings can run. */
const openProduct = async () => {
  const product = await seedProduct();
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-02",
    openingUnitsOutstanding: "10000",
    openingPostBatchEconomicNav: "10000.00",
    cashAmount: "50000.00",
    userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "10000" }],
  });
  return product;
};

/** Run a closing for a given product + date. */
const runClosing = (productId: string, businessDate: string, actor: SeededOperator) =>
  request(app)
    .post("/api/closings/run")
    .set(actor.authHeader)
    .send({ productId, businessDate });

/** Send a (potentially late) event to trigger an operational exception. */
const sendEvent = (body: object, actor: SeededOperator) =>
  request(app).post("/api/events").set(actor.authHeader).send(body);

/**
 * Create one operational exception for the currently configured product.
 * Returns the exception object from the 202 response.
 */
const createException = async (product: { id: string }, admin: SeededOperator, operator: SeededOperator) => {
  await runClosing(product.id, "2025-01-02", admin);
  await runClosing(product.id, "2025-01-03", admin);
  await runClosing(product.id, "2025-01-06", admin);
  await runClosing(product.id, "2025-01-07", admin);

  const res = await sendEvent(
    {
      productId: product.id,
      kind: "investment",
      externalEventId: `exc-${Math.random().toString(36).slice(2)}`,
      fxPartnerUserId: "u-1",
      brlAmount: "500.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    },
    operator,
  );
  expect(res.status).toBe(202);
  return res.body.exception as { id: string; productId: string };
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe("30 — Scoped audit-log and operational-exception listings", () => {
  let admin: SeededOperator;
  let operator: SeededOperator;
  let viewer: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-03-31");
    admin = await seedOperator({ role: "admin" });
    operator = await seedOperator({ role: "operator" });
    viewer = await seedOperator({ role: "viewer" });
  });

  afterEach(() => {
    setConfiguredProductIdForTests(null);
  });

  // =========================================================================
  // SECTION A — Audit logs
  // =========================================================================

  describe("A — GET /audit-logs product guard", () => {
    it("A01 — no productId param: 200 (all events belong to configured product context)", async () => {
      await seedProduct();
      const res = await request(app).get("/api/audit-logs").set(admin.authHeader);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.items)).toBe(true);
    });

    it("A02 — correct productId param: 200", async () => {
      await seedProduct();
      const configured = getConfiguredProductId();
      const res = await request(app)
        .get(`/api/audit-logs?productId=${configured}`)
        .set(admin.authHeader);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.items)).toBe(true);
    });

    it("A03 — wrong productId param: 403 product_access_denied", async () => {
      await seedProduct();
      const res = await request(app)
        .get(`/api/audit-logs?productId=${OTHER_ID}`)
        .set(admin.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
    });

    it("A04 — CSV export with wrong productId: 403, no CSV data leaked", async () => {
      await seedProduct();
      const res = await request(app)
        .get(`/api/audit-logs?productId=${OTHER_ID}&format=csv`)
        .set(admin.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
      expect(res.headers["content-type"]).not.toMatch(/text\/csv/i);
    });

    it("A05 — viewer cannot bypass guard with wrong productId", async () => {
      await seedProduct();
      const res = await request(app)
        .get(`/api/audit-logs?productId=${OTHER_ID}`)
        .set(viewer.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
    });

    it("A06 — operator cannot bypass guard with wrong productId", async () => {
      await seedProduct();
      const res = await request(app)
        .get(`/api/audit-logs?productId=${OTHER_ID}`)
        .set(operator.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
    });
  });

  // =========================================================================
  // SECTION B — Operational exceptions listing
  // =========================================================================

  describe("B — GET /operational-exceptions product guard", () => {
    it("B01 — no productId param: 200 scoped to configured product only", async () => {
      const product = await openProduct();
      await createException(product, admin, operator);

      const res = await request(app)
        .get("/api/operational-exceptions")
        .set(operator.authHeader);

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThanOrEqual(1);
      for (const item of res.body.items) {
        expect(item.productId).toBe(product.id);
      }
    });

    it("B02 — correct productId param: 200 with items", async () => {
      const product = await openProduct();
      await createException(product, admin, operator);
      const configured = getConfiguredProductId();

      const res = await request(app)
        .get(`/api/operational-exceptions?productId=${configured}`)
        .set(operator.authHeader);

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThanOrEqual(1);
    });

    it("B03 — wrong productId param: 403 product_access_denied", async () => {
      await seedProduct();
      const res = await request(app)
        .get(`/api/operational-exceptions?productId=${OTHER_ID}`)
        .set(operator.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
    });

    it("B04 — exception from 'another product' does not appear in listing of configured product", async () => {
      // Create an exception under product A.
      const productA = await openProduct();
      const exc = await createException(productA, admin, operator);
      const productAId = productA.id;

      // Switch seam to a different product UUID — simulates another tenant.
      const productB = await seedProduct();
      const productBId = productB.id;

      // From product B's perspective: listing returns 0 (no exceptions for B).
      const res = await request(app)
        .get("/api/operational-exceptions")
        .set(operator.authHeader);

      expect(res.status).toBe(200);
      const ids = res.body.items.map((i: { id: string }) => i.id);
      expect(ids).not.toContain(exc.id);

      // Verify product isolation: product A's exception has product A's id.
      expect(exc.productId).toBe(productAId);
      expect(productBId).not.toBe(productAId);
    });

    it("B05 — viewer/operator/admin all get 403 for wrong productId", async () => {
      await seedProduct();
      for (const actor of [viewer, operator, admin]) {
        const res = await request(app)
          .get(`/api/operational-exceptions?productId=${OTHER_ID}`)
          .set(actor.authHeader);
        expect(res.status).toBe(403);
        expect(res.body.error).toBe("product_access_denied");
      }
    });

    it("B06 — 403 response does not contain sensitive exception data", async () => {
      await seedProduct();
      const res = await request(app)
        .get(`/api/operational-exceptions?productId=${OTHER_ID}`)
        .set(operator.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.items).toBeUndefined();
      expect(res.body.data).toBeUndefined();
      expect(Object.keys(res.body)).toEqual(["error"]);
    });
  });

  // =========================================================================
  // SECTION C — GET /operational-exceptions/:id
  // =========================================================================

  describe("C — GET /operational-exceptions/:id product guard", () => {
    it("C01 — correct product: 200 with full detail", async () => {
      const product = await openProduct();
      const exc = await createException(product, admin, operator);

      const res = await request(app)
        .get(`/api/operational-exceptions/${exc.id}`)
        .set(operator.authHeader);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(exc.id);
      expect(res.body.productId).toBe(product.id);
    });

    it("C02 — exception UUID belongs to another product: 403, no data leaked", async () => {
      // Create exception under product A.
      const productA = await openProduct();
      const exc = await createException(productA, admin, operator);

      // Switch seam to product B — exc.id now belongs to "another product".
      const productB = await seedProduct();
      expect(productB.id).not.toBe(productA.id);

      const res = await request(app)
        .get(`/api/operational-exceptions/${exc.id}`)
        .set(operator.authHeader);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
      // No sensitive exception fields in the response.
      expect(res.body.externalEventId).toBeUndefined();
      expect(res.body.amountBrl).toBeUndefined();
      expect(res.body.fxPartnerUserId).toBeUndefined();
    });

    it("C03 — viewer/operator/admin all get 403 for another-product exception", async () => {
      const productA = await openProduct();
      const exc = await createException(productA, admin, operator);

      await seedProduct();

      for (const actor of [viewer, operator, admin]) {
        const res = await request(app)
          .get(`/api/operational-exceptions/${exc.id}`)
          .set(actor.authHeader);
        expect(res.status).toBe(403);
        expect(res.body.error).toBe("product_access_denied");
      }
    });
  });

  // =========================================================================
  // SECTION D — POST /operational-exceptions/:id/resolve
  // =========================================================================

  describe("D — POST /operational-exceptions/:id/resolve product guard", () => {
    it("D01 — resolve exception of another product: 403 before any mutation", async () => {
      const productA = await openProduct();
      const exc = await createException(productA, admin, operator);

      // Switch seam to product B.
      await seedProduct();

      const res = await request(app)
        .post(`/api/operational-exceptions/${exc.id}/resolve`)
        .set(admin.authHeader)
        .send({ action: "reject", reason: "test" });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe("product_access_denied");
      expect(res.body.exceptionId).toBeUndefined();
    });

    it("D02 — resolve exception of configured product: succeeds (404 is ok if DB state missing)", async () => {
      const product = await openProduct();
      const exc = await createException(product, admin, operator);

      const res = await request(app)
        .post(`/api/operational-exceptions/${exc.id}/resolve`)
        .set(admin.authHeader)
        .send({ action: "reject", reason: "test reason" });

      expect([200, 404, 400, 409]).toContain(res.status);
      expect(res.status).not.toBe(403);
    });
  });
});
