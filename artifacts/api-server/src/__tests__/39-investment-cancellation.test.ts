import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, isNull } from "drizzle-orm";
import {
  auditEvents,
  cashAccounts,
  cashMovements,
  cotaHistory,
  db,
  investmentRequests,
  navSnapshots,
  pendingInvestmentAllocations,
  unitLedger,
} from "@workspace/db";
import app from "../app";
import { registerEvent } from "../services/events";
import { registerCashTransfer } from "../services/cash-transfers";
import { todayInBrasilia } from "../services/liquidity-planning";
import {
  seedCalendar,
  seedOpeningBalance,
  seedProduct,
  truncateAll,
} from "./helpers";
import {
  installTestAuthResolver,
  seedOperator,
  type SeededOperator,
} from "./auth-helpers";

describe("pre-cotization investment cancellation", () => {
  let admin: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-01-31");
    admin = await seedOperator({ role: "admin" });
  });

  const seedPendingInvestment = async (externalEventId: string) => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      cashAmount: "1000.00",
    });
    await registerEvent({
      productId: product.id,
      kind: "investment",
      externalEventId,
      fxPartnerUserId: "investment-user",
      brlAmount: "104.26",
      receivedAtUtc: "2025-01-03T15:00:00Z",
    });

    const [investment] = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    const [bankAccount] = await db
      .select()
      .from(cashAccounts)
      .where(
        and(
          eq(cashAccounts.productId, product.id),
          eq(cashAccounts.kind, "bank"),
        ),
      );

    expect(investment).toBeDefined();
    expect(bankAccount).toBeDefined();
    return { product, investment: investment!, bankAccount: bankAccount! };
  };

  it("rejects a pending investment, reverses cash, releases all allocation types, and audits", async () => {
    const { product, investment, bankAccount } =
      await seedPendingInvestment("inv-cancel-happy");

    await db.insert(pendingInvestmentAllocations).values({
      productId: product.id,
      investmentRequestId: investment.id,
      allocationType: "asset",
      assetTicker: "LFTS11",
      assetQuantity: "1",
      amountBrlAtAllocation: "100.00",
      createdAtBusinessDate: "2025-01-03",
      reason: "test_asset_pending_cotization",
    });

    const [unitRowsBefore, cotaRowsBefore, navRowsBefore] = await Promise.all([
      db.select().from(unitLedger),
      db.select().from(cotaHistory),
      db.select().from(navSnapshots),
    ]);

    const response = await request(app)
      .post(`/api/investment-requests/${investment.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id, reason: "qa: reject investment" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ok: true,
      id: investment.id,
      status: "rejected",
    });

    const [updatedInvestment] = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.id, investment.id));
    expect(updatedInvestment!.status).toBe("rejected");
    expect(updatedInvestment!.cotizedAt).toBeNull();
    expect(updatedInvestment!.cotaUsed).toBeNull();
    expect(updatedInvestment!.unitsIssued).toBeNull();

    const allocations = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        eq(pendingInvestmentAllocations.investmentRequestId, investment.id),
      );
    expect(allocations).toHaveLength(2);
    expect(
      allocations.every(
        (allocation) =>
          allocation.releasedAtBusinessDate === todayInBrasilia(),
      ),
    ).toBe(true);

    const reversals = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityType, "investment_request"),
          eq(cashMovements.relatedEntityId, investment.id),
          eq(cashMovements.reason, "investment_rejected_reversal"),
        ),
      );
    expect(reversals).toHaveLength(1);
    expect(reversals[0]!.amount).toBe("-104.26");
    expect(reversals[0]!.accountId).toBe(bankAccount.id);

    const [accountAfter] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.id, bankAccount.id));
    expect(accountAfter!.currentBalance).toBe("1000.00");

    const audits = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityType, "investment_request"),
          eq(auditEvents.entityId, investment.id),
          eq(auditEvents.action, "investment.rejected"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actor).toBe(admin.email);
    expect(audits[0]!.reason).toBe("qa: reject investment");

    const closingInputs = await request(app)
      .get("/api/closing-inputs")
      .set(admin.authHeader)
      .query({
        productId: product.id,
        businessDate: investment.cotizationBusinessDate,
      });
    expect(closingInputs.status).toBe(200);
    // Each allocation must carry productId so the "Rejeitar aporte" button
    // can include it in the cancel request body.
    expect(
      closingInputs.body.pendingAllocations.every(
        (allocation: { productId?: string }) =>
          typeof allocation.productId === "string",
      ),
    ).toBe(true);
    expect(
      closingInputs.body.pendingAllocations.some(
        (allocation: { investmentRequestId: string }) =>
          allocation.investmentRequestId === investment.id,
      ),
    ).toBe(false);

    const [unitRowsAfter, cotaRowsAfter, navRowsAfter] = await Promise.all([
      db.select().from(unitLedger),
      db.select().from(cotaHistory),
      db.select().from(navSnapshots),
    ]);
    expect(unitRowsAfter).toEqual(unitRowsBefore);
    expect(cotaRowsAfter).toEqual(cotaRowsBefore);
    expect(navRowsAfter).toEqual(navRowsBefore);
  });

  it("is idempotent and never creates a second cash reversal", async () => {
    const { product, investment, bankAccount } =
      await seedPendingInvestment("inv-cancel-idempotent");

    const first = await request(app)
      .post(`/api/investment-requests/${investment.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id });
    const second = await request(app)
      .post(`/api/investment-requests/${investment.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const reversals = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, investment.id),
          eq(cashMovements.reason, "investment_rejected_reversal"),
        ),
      );
    expect(reversals).toHaveLength(1);

    const [accountAfter] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.id, bankAccount.id));
    expect(accountAfter!.currentBalance).toBe("1000.00");

    const activeAllocations = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        and(
          eq(
            pendingInvestmentAllocations.investmentRequestId,
            investment.id,
          ),
          isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
        ),
      );
    expect(activeAllocations).toHaveLength(0);
  });

  it("repairs an SQL-rejected investment whose cash and allocation were not reversed", async () => {
    const { product, investment, bankAccount } =
      await seedPendingInvestment("inv-cancel-sql-rejected");

    await db
      .update(investmentRequests)
      .set({ status: "rejected" })
      .where(eq(investmentRequests.id, investment.id));

    const response = await request(app)
      .post(`/api/investment-requests/${investment.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id, reason: "repair stale SQL rejection" });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("rejected");

    const [accountAfter] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.id, bankAccount.id));
    expect(accountAfter!.currentBalance).toBe("1000.00");

    const activeAllocations = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        and(
          eq(
            pendingInvestmentAllocations.investmentRequestId,
            investment.id,
          ),
          isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
        ),
      );
    expect(activeAllocations).toHaveLength(0);

    const reversals = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, investment.id),
          eq(cashMovements.reason, "investment_rejected_reversal"),
        ),
      );
    expect(reversals).toHaveLength(1);
    expect(reversals[0]!.amount).toBe("-104.26");
  });

  it("reverses each active cash allocation even when another allocation was already reversed", async () => {
    const { product, investment, bankAccount } =
      await seedPendingInvestment("inv-cancel-partial-reversal");
    const [originalAllocation] = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(
        eq(pendingInvestmentAllocations.investmentRequestId, investment.id),
      );
    expect(originalAllocation).toBeDefined();

    const [secondAllocation] = await db
      .insert(pendingInvestmentAllocations)
      .values({
        productId: product.id,
        investmentRequestId: investment.id,
        allocationType: "cash",
        cashAccountId: bankAccount.id,
        amountBrlAtAllocation: "20.00",
        createdAtBusinessDate: "2025-01-03",
        reason: "test_second_cash_allocation",
      })
      .returning();
    await db.insert(cashMovements).values({
      productId: product.id,
      accountId: bankAccount.id,
      amount: "20.00",
      reason: "test_second_cash_received",
      relatedEntityType: "investment_request",
      relatedEntityId: investment.id,
      businessDate: "2025-01-03",
      createdBy: "test",
    });
    await db
      .update(cashAccounts)
      .set({ currentBalance: "1124.26" })
      .where(eq(cashAccounts.id, bankAccount.id));

    await db.insert(cashMovements).values({
      productId: product.id,
      accountId: bankAccount.id,
      amount: "-104.26",
      reason: "investment_rejected_reversal",
      relatedEntityType: "investment_request",
      relatedEntityId: investment.id,
      businessDate: todayInBrasilia(),
      bankRef: `pending_investment_allocation:${originalAllocation!.id}`,
      createdBy: "prior-repair",
    });
    await db
      .update(cashAccounts)
      .set({ currentBalance: "1020.00" })
      .where(eq(cashAccounts.id, bankAccount.id));

    const response = await request(app)
      .post(`/api/investment-requests/${investment.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id });
    expect(response.status).toBe(200);

    const reversals = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.relatedEntityId, investment.id),
          eq(cashMovements.reason, "investment_rejected_reversal"),
        ),
      );
    expect(reversals).toHaveLength(2);
    expect(
      reversals.find(
        (movement) =>
          movement.bankRef ===
          `pending_investment_allocation:${secondAllocation!.id}`,
      )?.amount,
    ).toBe("-20.00");

    const [accountAfter] = await db
      .select()
      .from(cashAccounts)
      .where(eq(cashAccounts.id, bankAccount.id));
    expect(accountAfter!.currentBalance).toBe("1000.00");
  });

  it("serializes cancellation with a cash transfer on another business date", async () => {
    const { product, investment, bankAccount } =
      await seedPendingInvestment("inv-cancel-concurrent-transfer");
    const [destination] = await db
      .insert(cashAccounts)
      .values({
        productId: product.id,
        name: "Secondary Bank",
        kind: "bank",
        currentBalance: "0",
      })
      .returning();

    const [cancelResponse] = await Promise.all([
      request(app)
        .post(`/api/investment-requests/${investment.id}/cancel`)
        .set(admin.authHeader)
        .send({ productId: product.id }),
      registerCashTransfer({
        productId: product.id,
        fromAccountId: bankAccount.id,
        toAccountId: destination!.id,
        amount: "50.00",
        businessDate: "2025-01-06",
        description: "concurrent transfer",
      }),
    ]);
    expect(cancelResponse.status).toBe(200);

    const [sourceAfter, destinationAfter] = await Promise.all([
      db
        .select()
        .from(cashAccounts)
        .where(eq(cashAccounts.id, bankAccount.id))
        .then((rows) => rows[0]),
      db
        .select()
        .from(cashAccounts)
        .where(eq(cashAccounts.id, destination!.id))
        .then((rows) => rows[0]),
    ]);
    expect(sourceAfter!.currentBalance).toBe("950.00");
    expect(destinationAfter!.currentBalance).toBe("50.00");
  });

  it("refuses a cotized investment and leaves every financial row unchanged", async () => {
    const { product, investment, bankAccount } =
      await seedPendingInvestment("inv-cancel-cotized");

    await db
      .update(investmentRequests)
      .set({
        status: "cotized",
        cotizedAt: new Date("2025-01-06T12:00:00Z"),
        cotaUsed: "1.00000000",
        unitsIssued: "104.26000000",
      })
      .where(eq(investmentRequests.id, investment.id));

    const [accountBefore, allocationsBefore, movementsBefore, auditsBefore] =
      await Promise.all([
        db
          .select()
          .from(cashAccounts)
          .where(eq(cashAccounts.id, bankAccount.id))
          .then((rows) => rows[0]),
        db
          .select()
          .from(pendingInvestmentAllocations)
          .where(
            eq(
              pendingInvestmentAllocations.investmentRequestId,
              investment.id,
            ),
          ),
        db
          .select()
          .from(cashMovements)
          .where(eq(cashMovements.relatedEntityId, investment.id)),
        db
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.entityId, investment.id)),
      ]);

    const response = await request(app)
      .post(`/api/investment-requests/${investment.id}/cancel`)
      .set(admin.authHeader)
      .send({ productId: product.id });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      error: "cannot_cancel",
      currentStatus: "cotized",
    });

    const [accountAfter, allocationsAfter, movementsAfter, auditsAfter] =
      await Promise.all([
        db
          .select()
          .from(cashAccounts)
          .where(eq(cashAccounts.id, bankAccount.id))
          .then((rows) => rows[0]),
        db
          .select()
          .from(pendingInvestmentAllocations)
          .where(
            eq(
              pendingInvestmentAllocations.investmentRequestId,
              investment.id,
            ),
          ),
        db
          .select()
          .from(cashMovements)
          .where(eq(cashMovements.relatedEntityId, investment.id)),
        db
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.entityId, investment.id)),
      ]);

    expect(accountAfter).toEqual(accountBefore);
    expect(allocationsAfter).toEqual(allocationsBefore);
    expect(movementsAfter).toEqual(movementsBefore);
    expect(auditsAfter).toEqual(auditsBefore);
  });

  it("returns 404 when the investment does not belong to the guarded product", async () => {
    const { product } = await seedPendingInvestment("inv-cancel-not-found");

    const response = await request(app)
      .post(
        "/api/investment-requests/00000000-0000-4000-8000-000000000000/cancel",
      )
      .set(admin.authHeader)
      .send({ productId: product.id });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "investment_not_found" });
  });
});