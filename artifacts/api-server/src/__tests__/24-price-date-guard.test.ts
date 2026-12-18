import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";

describe("24 — prices cannot rewrite a closed date", () => {
  let admin: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-01-31");
    admin = await seedOperator({ role: "admin" });
  });

  it("rejects a price on a closed date and accepts one on an open date", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      openingUnitsOutstanding: "1000",
      openingPostBatchEconomicNav: "1000.00",
      cashAmount: "1000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "1000" }],
    });

    // Close 2025-01-02 for this product.
    const closing = await request(app)
      .post("/api/closings/run")
      .set(admin.authHeader)
      .send({ productId: product.id, businessDate: "2025-01-02" });
    expect(closing.status).toBe(200);

    // A price write targeting the (now closed) 2025-01-02 must be rejected.
    const closed = await request(app)
      .post("/api/prices")
      .set(admin.authHeader)
      .send({
        productId: product.id,
        ticker: "LFTS11",
        businessDate: "2025-01-02",
        closePrice: "100.00",
      });
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe("date_already_closed");

    // A price write on a still-open date (2025-01-03) succeeds.
    const open = await request(app)
      .post("/api/prices")
      .set(admin.authHeader)
      .send({
        productId: product.id,
        ticker: "LFTS11",
        businessDate: "2025-01-03",
        closePrice: "100.00",
      });
    expect(open.status).toBe(200);
  });
});
