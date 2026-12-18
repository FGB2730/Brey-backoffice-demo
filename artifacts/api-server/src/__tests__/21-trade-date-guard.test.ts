import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { db, assetPositions } from "@workspace/db";
import { eq } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerTrade, TradeValidationError } from "../services/trades";
import { setAssetPrice } from "../services/prices";
import { runAndPersistClosing } from "../services/closing";

// ---------------------------------------------------------------------------
// Helper: minimal product with opening balance of R$10.000 caixa, 10.000
// units outstanding, cota 1.000000.  Calendar covers all test dates.
// ---------------------------------------------------------------------------
async function setup() {
  const product = await seedProduct();
  await seedOpeningBalance(product.id, {
    effectiveBusinessDate: "2025-01-01",
    openingCota: "1.00000000",
    openingUnitsOutstanding: "10000",
    openingPostBatchEconomicNav: "10000.00",
    cashAmount: "10000.00",
    userPositions: [{ fxPartnerUserId: "u-A", unitsTotal: "10000" }],
  });
  return product;
}

describe("21 — Trade date guard: prevent backdated trades against closed dates", () => {
  beforeAll(async () => {
    await seedCalendar("2024-12-29", "2025-01-31");
  });

  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-01-31");
  });

  // -------------------------------------------------------------------------
  // Test 1 — trade registered BEFORE closing D is included in the D snapshot
  // -------------------------------------------------------------------------
  it("T1: trade registered before closing D is captured in the D closing snapshot", async () => {
    const product = await setup();

    // Register LFTS11 trade for 2025-01-02 BEFORE closing that date.
    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100" });
    await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "buy",
      quantity: "50",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-02",
    });

    // Position must exist before the closing.
    const posBefore = await db
      .select()
      .from(assetPositions)
      .where(eq(assetPositions.productId, product.id));
    expect(posBefore).toHaveLength(1);
    expect(posBefore[0]!.quantity).toBe("50.00000000");

    // Close 2025-01-02 — engine sees the trade position (current state).
    const result = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
    });
    expect(result.status).toBe("closed");

    // Snapshot reconciliation includes the LFTS11 MTM line (50 * 100 = 5000).
    const lftsLine = result.reconciliation.find((l) => l.label.includes("LFTS11"));
    expect(lftsLine).toBeDefined();
    expect(Number(lftsLine!.amount)).toBeCloseTo(5000, 2);
  });

  // -------------------------------------------------------------------------
  // Test 2 — trade for the SAME closed date is blocked
  // -------------------------------------------------------------------------
  it("T2: trade with tradeBusinessDate = D is blocked after D is already closed", async () => {
    const product = await setup();

    // Close 2025-01-02.
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-02" });

    // Attempt to register a trade for 2025-01-02 → must be blocked.
    await expect(
      registerTrade({
        productId: product.id,
        ticker: "LFTS11",
        side: "buy",
        quantity: "10",
        grossPrice: "100",
        tradeBusinessDate: "2025-01-02",
      }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof TradeValidationError && e.code === "date_already_closed",
    );
  });

  // -------------------------------------------------------------------------
  // Test 3 — trade for D-1 is blocked when D is already closed
  // -------------------------------------------------------------------------
  it("T3: trade with tradeBusinessDate < most-recent closed date is blocked", async () => {
    const product = await setup();

    // Close 2025-01-02 then 2025-01-03.
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-02" });
    await runAndPersistClosing({ productId: product.id, businessDate: "2025-01-03" });

    // Attempt to register a trade for 2025-01-02 (D-1 relative to last close).
    await expect(
      registerTrade({
        productId: product.id,
        ticker: "LFTS11",
        side: "buy",
        quantity: "10",
        grossPrice: "100",
        tradeBusinessDate: "2025-01-02",
      }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof TradeValidationError && e.code === "date_already_closed",
    );
  });

  // -------------------------------------------------------------------------
  // Test 4 — known MVP limitation: future-dated trade entered before closing D
  // contaminates the D snapshot.
  //
  // This test DOCUMENTS the limitation rather than asserting it is fixed.
  // The UI warning in Carteira covers this operationally.
  // Resolution requires full as-of reconstruction of positions (deferred).
  // -------------------------------------------------------------------------
  it("T4 (known limitation): future-dated trade entered before closing D contaminates the D snapshot", async () => {
    const product = await setup();

    await setAssetPrice({ ticker: "LFTS11", businessDate: "2025-01-02", closePrice: "100" });

    // Register a trade for 2025-01-03 (D+1) BEFORE closing 2025-01-02 (D).
    await registerTrade({
      productId: product.id,
      ticker: "LFTS11",
      side: "buy",
      quantity: "50",
      grossPrice: "100",
      tradeBusinessDate: "2025-01-03",
    });

    // Close 2025-01-02 — engine reads current assetPositions, which already
    // includes the D+1 trade.  The snapshot will include LFTS11 even though
    // the economic execution date was 2025-01-03.
    const result = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
    });
    expect(result.status).toBe("closed");

    // KNOWN LIMITATION documented here: LFTS11 line IS present in the D
    // reconciliation, despite tradeBusinessDate being D+1.
    const lftsLine = result.reconciliation.find((l) => l.label.includes("LFTS11"));
    expect(lftsLine).toBeDefined(); // contamination confirmed — snapshot is wrong

    // Mitigation: the UI warning in Carteira instructs the operator:
    // "Não lance operações futuras antes de fechar as datas anteriores."
    // Full fix (engine reads positions as-of closing date from movement history)
    // is deferred beyond MVP.
  });
});
