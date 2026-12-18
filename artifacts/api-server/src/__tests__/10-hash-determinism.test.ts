import { describe, it, expect, beforeEach } from "vitest";
import { runClosing, hashObject } from "@workspace/calc";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { setAssetPrice } from "../services/prices";
import { loadClosingInput, runAndPersistClosing } from "../services/closing";

describe("10 — Engine is deterministic; dry-run hash matches real-run hash", () => {
  beforeEach(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("running the same input twice produces identical input_hash and output_hash", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, { effectiveBusinessDate: "2025-01-01" });

    const input = await loadClosingInput({ productId: product.id, businessDate: "2025-01-02" });
    const r1 = runClosing(input);
    const r2 = runClosing(input);
    expect(r1.inputHash).toBe(r2.inputHash);
    expect(r1.outputHash).toBe(r2.outputHash);
    // and key ordering doesn't matter:
    expect(hashObject({ a: 1, b: 2 })).toBe(hashObject({ b: 2, a: 1 }));
  });

  it("dry-run produces the same hashes as the real closing run for an unchanged input", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, { effectiveBusinessDate: "2025-01-01" });

    void (await setAssetPrice); // referenced for type-narrowing import; no-op

    const dry = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
      dryRun: true,
    });
    expect(dry.status).toBe("dry_run");

    const real = await runAndPersistClosing({
      productId: product.id,
      businessDate: "2025-01-02",
      dryRun: false,
    });
    expect(real.status).toBe("closed");
    expect(real.inputHash).toBe(dry.inputHash);
    expect(real.outputHash).toBe(dry.outputHash);
  });
});
