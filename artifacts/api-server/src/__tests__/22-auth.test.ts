import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll, seedProduct } from "./helpers";
import { installTestAuthResolver, seedOperator, TEST_USER_HEADER } from "./auth-helpers";
import { setConfiguredProductIdForTests } from "../middlewares/product-guard";

// The UUID used by all product-guard–aware tests in this file.
const CONFIGURED_PRODUCT_ID = "00000000-0000-4000-8000-000000000001";

describe("22 — operator authentication & role matrix", () => {
  beforeEach(async () => {
    installTestAuthResolver();
    setConfiguredProductIdForTests(CONFIGURED_PRODUCT_ID);
    await truncateAll();
  });

  afterEach(() => {
    setConfiguredProductIdForTests(null);
  });

  it("rejects requests with no identity (401 unauthorized)", async () => {
    const res = await request(app).get("/api/me");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("unauthorized");
  });

  it("rejects a verified user with no operators row (403 not_an_operator)", async () => {
    const res = await request(app).get("/api/me").set(TEST_USER_HEADER, "ghost-user");
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("not_an_operator");
  });

  it("rejects an inactive operator (403 operator_inactive)", async () => {
    const op = await seedOperator({ role: "admin", isActive: false });
    const res = await request(app).get("/api/me").set(op.authHeader);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("operator_inactive");
  });

  it("GET /api/me returns the trusted operator context", async () => {
    const op = await seedOperator({ role: "operator" });
    const res = await request(app).get("/api/me").set(op.authHeader);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: op.id,
      email: op.email,
      role: "operator",
      isActive: true,
    });
  });

  it("requireRole blocks a viewer from a mutation (403 forbidden_role)", async () => {
    const viewer = await seedOperator({ role: "viewer" });
    const res = await request(app)
      .post("/api/prices")
      .set(viewer.authHeader)
      .send({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100.00" });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden_role");
  });

  it("requireRole lets an operator through the role gate", async () => {
    const op = await seedOperator({ role: "operator" });
    const res = await request(app)
      .post("/api/prices")
      .set(op.authHeader)
      .send({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100.00" });
    // Passes both requireOperator and requireRole; the write itself succeeds
    // because no closed daily_closing conflicts with the date.
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
    expect(res.status).toBe(200);
  });

  // ── Case 7: admin consegue ação admin ──────────────────────────────────────
  it("admin reaches an admin-only route (PATCH /products/:id)", async () => {
    const admin = await seedOperator({ role: "admin" });
    // Must use the configured product UUID; otherwise the product guard returns
    // 403 before the handler runs (no role bypasses the product guard).
    const res = await request(app)
      .patch(`/api/products/${CONFIGURED_PRODUCT_ID}`)
      .set(admin.authHeader)
      .send({ name: "Test" });
    // Passed the role gate AND product guard → handler ran → 404 (product not in empty test DB)
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
    expect(res.status).toBe(404);
  });

  // ── Case 8: operator bloqueado em ação admin ───────────────────────────────
  it("operator is blocked by an admin-only route (403 forbidden_role)", async () => {
    const op = await seedOperator({ role: "operator" });
    const res = await request(app)
      .patch("/api/products/00000000-0000-0000-0000-000000000000")
      .set(op.authHeader)
      .send({ name: "Test" });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden_role");
  });

  // ── Case 9: viewer bloqueado em ação admin ─────────────────────────────────
  it("viewer is blocked by an admin-only route (403 forbidden_role)", async () => {
    const viewer = await seedOperator({ role: "viewer" });
    const res = await request(app)
      .patch("/api/products/00000000-0000-0000-0000-000000000000")
      .set(viewer.authHeader)
      .send({ name: "Test" });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden_role");
  });

  // ── Case 10: x-operator-role header ignorado ──────────────────────────────
  it("x-operator-role: admin header does not elevate a viewer's role", async () => {
    const viewer = await seedOperator({ role: "viewer" });
    const res = await request(app)
      .patch("/api/products/00000000-0000-0000-0000-000000000000")
      .set(viewer.authHeader)
      .set("x-operator-role", "admin")
      .send({ name: "Test" });
    // Role gate still reads from req.operator (DB), not the header
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden_role");
  });

  // ── Case 11: x-operator-actor header ignorado ─────────────────────────────
  it("x-operator-actor header does not influence the identity in /api/me", async () => {
    const op = await seedOperator({ role: "operator" });
    const res = await request(app)
      .get("/api/me")
      .set(op.authHeader)
      .set("x-operator-actor", "spoofed@attacker.com");
    expect(res.status).toBe(200);
    // email comes from the operators row, not from any header
    expect(res.body.email).toBe(op.email);
    expect(res.body.email).not.toBe("spoofed@attacker.com");
  });

  // ── Case 12: ator do fechamento vem do operador autenticado ───────────────
  it("body.actor field is silently stripped by schema — not a validation error", async () => {
    const op = await seedOperator({ role: "operator" });
    const res = await request(app)
      .post("/api/closings/run")
      .set(op.authHeader)
      .send({
        productId: CONFIGURED_PRODUCT_ID,  // must be the configured ID — guard rejects others
        businessDate: "2025-01-01",
        dryRun: true,
        actor: "spoofed-actor",  // extra field not in closingRunSchema
      });
    // Passes auth + role + product guards. Fails for business reasons (no opening balance), not
    // because actor was rejected. If actor were honoured, the schema would
    // need to accept it — and it doesn't (Zod strips unknown keys).
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
    expect(res.body.error).not.toBe("invalid_body");
  });

  // ── Cases 13-14: dev routes rejeitam viewer e operator ────────────────────
  it("dev route rejects a viewer (403 forbidden_role)", async () => {
    const viewer = await seedOperator({ role: "viewer" });
    const res = await request(app)
      .post("/api/dev/seed-demo")
      .set(viewer.authHeader);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden_role");
  });

  it("dev route rejects an operator (403 forbidden_role)", async () => {
    const op = await seedOperator({ role: "operator" });
    const res = await request(app)
      .post("/api/dev/seed-demo")
      .set(op.authHeader);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("forbidden_role");
  });

  // ── Case 15: admin pode acessar rotas dev (fora de produção) ──────────────
  it("dev route allows an admin outside production (NODE_ENV=test)", async () => {
    const admin = await seedOperator({ role: "admin" });
    const res = await request(app)
      .post("/api/dev/seed-demo")
      .set(admin.authHeader);
    // Role gate passed. May be 200 (seed ran) or 500 (business error) — never 401/403.
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });
});
