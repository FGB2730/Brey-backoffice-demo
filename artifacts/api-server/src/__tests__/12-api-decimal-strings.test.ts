import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";

describe("12 — API decimal fields round-trip as JSON strings (no precision loss)", () => {
  let admin: SeededOperator;
  beforeAll(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
    admin = await seedOperator({ role: "admin" });
  });

  it("POST /api/closings/run returns decimal fields as strings", async () => {
    const product = await seedProduct();
    // Use a value that would lose precision if serialized as float64
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-01",
      openingCota: "1.00000000",
      openingUnitsOutstanding: "12345.67891234",
      openingPostBatchEconomicNav: "12345.67",
      cashAmount: "12345.67",
      userPositions: [{ fxPartnerUserId: "u-A", unitsTotal: "12345.67891234" }],
    });

    const res = await request(app)
      .post("/api/closings/run")
      .set(admin.authHeader)
      .send({ productId: product.id, businessDate: "2025-01-02" });

    expect(res.status).toBe(200);
    // The raw body must contain decimal values as JSON strings (with quotes).
    expect(res.text).toMatch(/"officialCota":"\d+\.\d{8}"/);
    expect(res.text).toMatch(/"preBatchEconomicNav":"\d+\.\d{2}"/);
    expect(res.text).toMatch(/"unitsOutstandingAfterBatch":"\d+\.\d{8}"/);

    // Parsed structure: strings, never numbers.
    expect(typeof res.body.officialCota).toBe("string");
    expect(typeof res.body.preBatchEconomicNav).toBe("string");
    expect(typeof res.body.unitsOutstandingAfterBatch).toBe("string");
    expect(typeof res.body.feeProvisionToday).toBe("string");
    expect(typeof res.body.batchUnitsIssued).toBe("string");

    // Hash fields are strings (not numbers, not undefined).
    expect(typeof res.body.inputHash).toBe("string");
    expect(typeof res.body.outputHash).toBe("string");
    expect(res.body.inputHash).toHaveLength(64);
  });
});
