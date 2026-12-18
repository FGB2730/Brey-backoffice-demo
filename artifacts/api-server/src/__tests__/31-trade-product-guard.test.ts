/**
 * 31 — Trade endpoint: cross-product pending investment guard
 *
 * Verifies that:
 *  - A trade cannot consume a pending investment that belongs to a different product.
 *  - No financial table is mutated when the guard fires.
 *  - admin and operator roles receive the same 403 — no role bypass.
 *  - A trade that uses a pending investment from the SAME configured product still works.
 *  - A non-existent pending investment ID keeps the existing 400 error.
 *  - Sending a spoofed productId in the body does not bypass the product check on ir.productId.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import {
  db,
  trades,
  cashMovements,
  assetMovements,
  assetPositions,
  pendingInvestmentAllocations,
  investmentRequests,
} from "@workspace/db";
import { eq, and } from "drizzle-orm";
import {
  truncateAll,
  seedCalendar,
  seedProduct,
  seedOpeningBalance,
} from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";
import { setConfiguredProductIdForTests } from "../middlewares/product-guard";
import { registerEvent } from "../services/events";

// ---------------------------------------------------------------------------
// Suite setup
// ---------------------------------------------------------------------------

describe("31 — Trade endpoint: cross-product pending investment guard", () => {
  let admin: SeededOperator;
  let operator: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
    operator = await seedOperator({ role: "operator" });
  });

  afterEach(() => {
    setConfiguredProductIdForTests(null);
  });

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Seed a product with an opening balance, register an investment event
   *  and return both the product and the resulting investmentRequest row. */
  const setupProductWithInvestment = async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });
    const evt = await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: `pix-${Math.random().toString(36).slice(2)}`,
      fxPartnerUserId: "u-1",
      brlAmount: "5000.00",
      receivedAtUtc: "2025-01-02T12:00:00Z",
    });
    const [ir] = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.eventId, evt.id))
      .limit(1);
    expect(ir).toBeTruthy();
    return { product, ir: ir! };
  };

  /** Count rows in the main financial tables to detect unexpected mutations. */
  const countFinancialRows = async () => ({
    trades: (await db.select().from(trades)).length,
    cashMovements: (await db.select().from(cashMovements)).length,
    assetMovements: (await db.select().from(assetMovements)).length,
    assetPositions: (await db.select().from(assetPositions)).length,
    pendingAllocations: (await db.select().from(pendingInvestmentAllocations)).length,
  });

  /** Minimal valid trade body. */
  const tradeBody = (productId: string, opts?: { fundedByPendingInvestmentId?: string }) => ({
    productId,
    ticker: "BOVA11",
    side: "buy",
    quantity: "10",
    grossPrice: "100",
    tradeBusinessDate: "2025-01-02",
    ...(opts?.fundedByPendingInvestmentId
      ? { fundedByPendingInvestmentId: opts.fundedByPendingInvestmentId }
      : {}),
  });

  // ===========================================================================
  // T01: trade of product B referencing investment of product A → 403
  // ===========================================================================
  it("T01 — trade with pending investment from another product: 403 product_access_denied", async () => {
    // Product A — seed with investment request.
    const { ir } = await setupProductWithInvestment();

    // Switch seam to product B (a different product).
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });

    const res = await request(app)
      .post("/api/trades")
      .set(operator.authHeader)
      .send(tradeBody(productB.id, { fundedByPendingInvestmentId: ir.id }));

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
    // No data from the foreign investment request leaks.
    expect(res.body.fxPartnerUserId).toBeUndefined();
    expect(res.body.brlAmount).toBeUndefined();
    expect(res.body.productId).toBeUndefined();
  });

  // ===========================================================================
  // T02: no financial table is altered on 403
  // ===========================================================================
  it("T02 — no financial table mutated when guard fires", async () => {
    const { ir } = await setupProductWithInvestment();
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });

    const before = await countFinancialRows();

    await request(app)
      .post("/api/trades")
      .set(operator.authHeader)
      .send(tradeBody(productB.id, { fundedByPendingInvestmentId: ir.id }));

    const after = await countFinancialRows();

    expect(after.trades).toBe(before.trades);
    expect(after.cashMovements).toBe(before.cashMovements);
    expect(after.assetMovements).toBe(before.assetMovements);
    expect(after.assetPositions).toBe(before.assetPositions);
    expect(after.pendingAllocations).toBe(before.pendingAllocations);
  });

  // ===========================================================================
  // T03: admin cannot bypass the guard
  // ===========================================================================
  it("T03 — admin cannot bypass cross-product guard", async () => {
    const { ir } = await setupProductWithInvestment();
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });

    const res = await request(app)
      .post("/api/trades")
      .set(admin.authHeader)
      .send(tradeBody(productB.id, { fundedByPendingInvestmentId: ir.id }));

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });

  // ===========================================================================
  // T04: operator also blocked (duplicate check for completeness)
  // ===========================================================================
  it("T04 — operator cannot bypass cross-product guard", async () => {
    const { ir } = await setupProductWithInvestment();
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });

    const res = await request(app)
      .post("/api/trades")
      .set(operator.authHeader)
      .send(tradeBody(productB.id, { fundedByPendingInvestmentId: ir.id }));

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");
  });

  // ===========================================================================
  // T05: same configured product — trade + pending investment continues to work
  // ===========================================================================
  it("T05 — trade and pending investment on the same configured product succeeds", async () => {
    const { product, ir } = await setupProductWithInvestment();

    const res = await request(app)
      .post("/api/trades")
      .set(operator.authHeader)
      .send(tradeBody(product.id, { fundedByPendingInvestmentId: ir.id }));

    // Should succeed (201) — the investment belongs to the same product.
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.fundedByPendingInvestmentId).toBe(ir.id);
  });

  // ===========================================================================
  // T06: non-existent pending investment ID keeps existing 400 error
  // ===========================================================================
  it("T06 — non-existent fundedByPendingInvestmentId returns 400 pending_investment_not_found", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });

    const res = await request(app)
      .post("/api/trades")
      .set(operator.authHeader)
      .send(
        tradeBody(product.id, {
          fundedByPendingInvestmentId: "00000000-0000-0000-0000-000000000000",
        }),
      );

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("pending_investment_not_found");
  });

  // ===========================================================================
  // T07: spoof — client sends body.productId matching configured product but
  //      fundedByPendingInvestmentId belongs to a DIFFERENT product.
  //      The guard must use ir.productId from the DB, not from the body.
  // ===========================================================================
  it("T07 — spoofing productId in body does not bypass the IR product check", async () => {
    // Seed product A and its investment.
    const { product: productA, ir } = await setupProductWithInvestment();

    // Seed product B; seam now points to B.
    const productB = await seedProduct();
    await seedOpeningBalance(productB.id, {
      effectiveBusinessDate: "2025-01-01",
      cashAmount: "50000.00",
    });

    // The body says productId = productB.id (passes route-level guard since
    // productB is the configured product), but the ir belongs to productA.
    // The service must catch that ir.productId !== trade.productId.
    const res = await request(app)
      .post("/api/trades")
      .set(operator.authHeader)
      .send(tradeBody(productB.id, { fundedByPendingInvestmentId: ir.id }));

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("product_access_denied");

    // Confirm no trades were inserted.
    const newTrades = await db
      .select()
      .from(trades)
      .where(eq(trades.productId, productB.id));
    expect(newTrades).toHaveLength(0);

    // Confirm investment A's pending allocations were not modified.
    const irAllocs = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(and(eq(pendingInvestmentAllocations.investmentRequestId, ir.id)));
    // All allocations should still be open (none released by the failed trade).
    const released = irAllocs.filter((a) => a.releasedAtBusinessDate !== null);
    expect(released).toHaveLength(0);
  });
});
