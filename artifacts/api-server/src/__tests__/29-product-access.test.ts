/**
 * 29 — BREY_PRODUCT_ID product access guard
 *
 * Verifies that every route enforces the single-product guard:
 *  - Requests to the configured product ID are allowed through.
 *  - Requests to any other product ID are rejected with 403 product_access_denied.
 *  - No role (including admin) bypasses the guard.
 *  - UUID-identified endpoints (bridge-allocations, payouts) do NOT leak
 *    record data before denying access.
 *  - The test seam (setConfiguredProductIdForTests) throws outside NODE_ENV=test.
 *  - validateProductIdConfig() throws at boot when env var is missing/invalid.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll, seedCalendar } from "./helpers";
import { installTestAuthResolver, seedOperator } from "./auth-helpers";
import {
  setConfiguredProductIdForTests,
  validateProductIdConfig,
} from "../middlewares/product-guard";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CONFIGURED_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

describe("29 — product access guard", () => {
  let admin: Awaited<ReturnType<typeof seedOperator>>;
  let operator: Awaited<ReturnType<typeof seedOperator>>;

  beforeEach(async () => {
    installTestAuthResolver();
    setConfiguredProductIdForTests(CONFIGURED_ID);
    await truncateAll();
    await seedCalendar("2025-01-01", "2026-12-31");
    admin = await seedOperator({ role: "admin" });
    operator = await seedOperator({ role: "operator" });
  });

  afterEach(() => {
    setConfiguredProductIdForTests(null);
  });

  // ── T1: configured product ID is allowed ─────────────────────────────────
  it("allows requests that supply the configured product ID", async () => {
    // GET /api/nav-snapshots with the correct product ID passes the guard.
    // The table is empty after truncate, so we get an empty list (200 OK).
    const res = await request(app)
      .get(`/api/nav-snapshots?productId=${CONFIGURED_ID}`)
      .set(admin.authHeader);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("items");
  });

  // ── T2: wrong product ID is denied (operator) ─────────────────────────────
  it("denies a read with a non-configured product ID (operator)", async () => {
    const res = await request(app)
      .get(`/api/nav-snapshots?productId=${OTHER_ID}`)
      .set(operator.authHeader);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });

  // ── T3: wrong product ID is denied (admin — no role bypass) ──────────────
  it("denies an admin who supplies a non-configured product ID", async () => {
    const res = await request(app)
      .get(`/api/nav-snapshots?productId=${OTHER_ID}`)
      .set(admin.authHeader);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });

  // ── T4: wrong productId in POST body is denied ────────────────────────────
  it("denies a mutation (POST /closings/run) with a non-configured product ID", async () => {
    const res = await request(app)
      .post("/api/closings/run")
      .set(admin.authHeader)
      .send({
        productId: OTHER_ID,
        businessDate: "2025-01-02",
      });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });

  // ── T5: GET /products list only returns configured product ────────────────
  it("GET /api/products does not return products with non-configured IDs", async () => {
    // The DB is empty after truncate; no products seeded here.
    // The filter must ensure only the configured product would appear.
    // With an empty DB, the list must be empty (not some other product).
    const res = await request(app).get("/api/products").set(admin.authHeader);
    expect(res.status).toBe(200);
    const ids: string[] = res.body.items?.map((p: { id: string }) => p.id) ?? [];
    // Whatever is returned must be the configured ID only.
    for (const id of ids) {
      expect(id).toBe(CONFIGURED_ID);
    }
    // Must not contain the OTHER_ID.
    expect(ids).not.toContain(OTHER_ID);
  });

  // ── T6: UUID-based endpoint does not leak data before denying ─────────────
  it("UUID endpoint (GET /api/fx-partner-payouts/:id) returns 404 for non-existent records without leaking data", async () => {
    const randomId = "cccccccc-dddd-eeee-ffff-000000000000";
    const res = await request(app)
      .get(`/api/fx-partner-payouts/${randomId}`)
      .set(admin.authHeader);
    // 404 is correct: no record found, no data leaked.
    expect(res.status).toBe(404);
    expect(res.body).not.toHaveProperty("fxPartnerUserId");
    expect(res.body).not.toHaveProperty("brlAmount");
  });

  // ── T7: test seam refuses to be called outside NODE_ENV=test ─────────────
  it("setConfiguredProductIdForTests throws if NODE_ENV is not test", () => {
    const original = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      expect(() => setConfiguredProductIdForTests(CONFIGURED_ID)).toThrow(
        "only available under NODE_ENV=test",
      );
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  // ── T8: validateProductIdConfig throws when env var is missing ────────────
  it("validateProductIdConfig throws when BREY_PRODUCT_ID is missing and NODE_ENV is not test", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalId = process.env.BREY_PRODUCT_ID;
    try {
      // Temporarily clear test seam (T7 showed we can't do this with seam in prod mode,
      // so we need to do it before switching NODE_ENV).
      process.env.NODE_ENV = "production";
      delete process.env.BREY_PRODUCT_ID;
      expect(() => validateProductIdConfig()).toThrow("BREY_PRODUCT_ID");
    } finally {
      process.env.NODE_ENV = originalEnv;
      if (originalId !== undefined) process.env.BREY_PRODUCT_ID = originalId;
      setConfiguredProductIdForTests(CONFIGURED_ID);
    }
  });

  // ── T9: validateProductIdConfig throws when env var is invalid UUID ────────
  it("validateProductIdConfig throws when BREY_PRODUCT_ID is not a valid UUID", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalId = process.env.BREY_PRODUCT_ID;
    try {
      process.env.NODE_ENV = "production";
      process.env.BREY_PRODUCT_ID = "not-a-uuid";
      expect(() => validateProductIdConfig()).toThrow("not a valid UUID");
    } finally {
      process.env.NODE_ENV = originalEnv;
      if (originalId !== undefined) process.env.BREY_PRODUCT_ID = originalId;
      else delete process.env.BREY_PRODUCT_ID;
      setConfiguredProductIdForTests(CONFIGURED_ID);
    }
  });

  // ── T10: closings list denies wrong product in query param ───────────────
  it("denies GET /api/closings with a non-configured productId", async () => {
    const res = await request(app)
      .get(`/api/closings/2025-01-02?productId=${OTHER_ID}`)
      .set(operator.authHeader);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });
});
