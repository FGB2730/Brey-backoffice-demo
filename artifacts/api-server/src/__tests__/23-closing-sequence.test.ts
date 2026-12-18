import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";

describe("23 — closings must run in chronological order", () => {
  let admin: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-01-31");
    admin = await seedOperator({ role: "admin" });
  });

  const runClosing = (productId: string, businessDate: string) =>
    request(app)
      .post("/api/closings/run")
      .set(admin.authHeader)
      .send({ productId, businessDate });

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

  it("allows the first closing after opening, then rejects skipping a business day", async () => {
    const product = await openProduct();

    const first = await runClosing(product.id, "2025-01-02");
    expect(first.status).toBe(200);

    // 2025-01-03 (Friday) is a business day and was NOT closed; skipping it to
    // close 2025-01-06 (Monday) must be rejected.
    const skipped = await runClosing(product.id, "2025-01-06");
    expect(skipped.status).toBe(409);
    expect(skipped.body.error).toBe("previous_business_day_not_closed");
    expect(skipped.body.previous_business_date).toBe("2025-01-03");
  });

  it("allows consecutive business-day closings", async () => {
    const product = await openProduct();
    expect((await runClosing(product.id, "2025-01-02")).status).toBe(200);
    expect((await runClosing(product.id, "2025-01-03")).status).toBe(200);
  });
});
