import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";

describe("26 — date-sensitive mutations cannot invalidate a closed snapshot", () => {
  let admin: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-01-31");
    admin = await seedOperator({ role: "admin" });
  });

  const openProduct = async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });
    return product;
  };

  const runClosing = (productId: string, businessDate: string) =>
    request(app)
      .post("/api/closings/run")
      .set(admin.authHeader)
      .send({ productId, businessDate });

  it("rejects reloading opening balances once a closing exists", async () => {
    const product = await openProduct();
    expect((await runClosing(product.id, "2025-01-02")).status).toBe(200);

    const reload = await request(app)
      .post("/api/opening-balances")
      .set(admin.authHeader)
      .send({
        productId: product.id,
        effectiveBusinessDate: "2025-01-01",
        openingCota: "1.00000000",
        openingUnitsOutstanding: "2000",
        openingPostBatchEconomicNav: "2000.00",
        openingFeePayable: "0",
        openingResidual: "0",
        openingCashByAccount: [{ accountName: "Main Bank", amount: "2000.00" }],
        openingAssetPositions: [],
        openingUserPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "2000" }],
      });
    expect(reload.status).toBe(409);
    expect(reload.body.error).toBe("date_already_closed");
  });

  it("rejects flipping a closed business day, allows future edits and idempotent re-sets", async () => {
    const product = await openProduct();
    expect((await runClosing(product.id, "2025-01-02")).status).toBe(200);

    // Flipping the (closed) 2025-01-02 from business day to holiday is rejected.
    const flip = await request(app)
      .post("/api/business-days")
      .set(admin.authHeader)
      .send({ entries: [{ date: "2025-01-02", isBusinessDay: false }] });
    expect(flip.status).toBe(409);
    expect(flip.body.error).toBe("date_already_closed");

    // Re-asserting the same value for the closed date is a no-op and allowed.
    const noop = await request(app)
      .post("/api/business-days")
      .set(admin.authHeader)
      .send({ entries: [{ date: "2025-01-02", isBusinessDay: true }] });
    expect(noop.status).toBe(200);

    // Editing a future date is always allowed.
    const future = await request(app)
      .post("/api/business-days")
      .set(admin.authHeader)
      .send({ entries: [{ date: "2025-01-20", isBusinessDay: false }] });
    expect(future.status).toBe(200);
  });
});
