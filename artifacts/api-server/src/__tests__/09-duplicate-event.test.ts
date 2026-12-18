import { describe, it, expect, beforeAll } from "vitest";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { registerEvent, DuplicateEventError } from "../services/events";

describe("09 — Duplicate external_event_id rejected", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-29", "2025-02-01");
  });

  it("second event with same (productId, source, externalEventId) throws DuplicateEventError", async () => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, { effectiveBusinessDate: "2025-01-01" });

    await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-001",
      fxPartnerUserId: "user-x",
      brlAmount: "100.00",
      receivedAtUtc: "2025-01-02T12:00:00Z",
    });

    await expect(
      registerEvent({
        productId: product.id,
        kind: "investment",
        externalEventId: "evt-001",
        fxPartnerUserId: "user-x",
        brlAmount: "100.00",
        receivedAtUtc: "2025-01-02T13:00:00Z",
      }),
    ).rejects.toBeInstanceOf(DuplicateEventError);
  });
});
