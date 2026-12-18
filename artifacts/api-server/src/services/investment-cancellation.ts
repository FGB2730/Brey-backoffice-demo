import {
  auditEvents,
  cashAccounts,
  cashMovements,
  db,
  investmentRequests,
  pendingInvestmentAllocations,
} from "@workspace/db";
import { D } from "@workspace/calc";
import { and, eq, isNull } from "drizzle-orm";
import { lockProduct, lockProductDate } from "./locks";
import { todayInBrasilia } from "./liquidity-planning";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class InvestmentCancellationError extends Error {
  constructor(
    public readonly code: "investment_not_found" | "cannot_cancel",
    message: string,
    public readonly currentStatus?: string,
  ) {
    super(message);
    this.name = "InvestmentCancellationError";
  }
}

export type CancelInvestmentRequestInput = {
  investmentRequestId: string;
  productId: string;
  actor: string;
  reason?: string | null;
};

/**
 * Rejects a pre-cotization investment and reverses its financial side-effects.
 *
 * The caller supplies the transaction so the route can keep the status change,
 * allocation release, cash reversal, balance update, and audit event atomic.
 * The release and compensating movement use today's Brasília operational date.
 */
export const cancelInvestmentRequest = async (
  tx: Tx,
  input: CancelInvestmentRequestInput,
) => {
  const releaseBusinessDate = todayInBrasilia();

  // Keep lock order consistent with closing: product first, then product/date.
  await lockProduct(tx, input.productId);
  await lockProductDate(tx, input.productId, releaseBusinessDate);

  const [current] = await tx
    .select()
    .from(investmentRequests)
    .where(
      and(
        eq(investmentRequests.id, input.investmentRequestId),
        eq(investmentRequests.productId, input.productId),
      ),
    )
    .limit(1);

  if (!current) {
    throw new InvestmentCancellationError(
      "investment_not_found",
      "investment request not found",
    );
  }

  const allowedStatus =
    current.status === "pending_cotization" || current.status === "rejected";
  const hasCotizedData =
    current.cotizedAt !== null ||
    current.cotaUsed !== null ||
    current.unitsIssued !== null;

  if (!allowedStatus || hasCotizedData) {
    throw new InvestmentCancellationError(
      "cannot_cancel",
      "investment already past cotization",
      current.status,
    );
  }

  const existingReversals = await tx
    .select({
      id: cashMovements.id,
      accountId: cashMovements.accountId,
      amount: cashMovements.amount,
      bankRef: cashMovements.bankRef,
    })
    .from(cashMovements)
    .where(
      and(
        eq(cashMovements.productId, input.productId),
        eq(cashMovements.reason, "investment_rejected_reversal"),
        eq(cashMovements.relatedEntityType, "investment_request"),
        eq(cashMovements.relatedEntityId, current.id),
      ),
    );

  // returning() makes the released rows the source of truth for this attempt:
  // an already-released allocation can never be reversed twice.
  const releasedAllocations = await tx
    .update(pendingInvestmentAllocations)
    .set({ releasedAtBusinessDate: releaseBusinessDate })
    .where(
      and(
        eq(pendingInvestmentAllocations.productId, input.productId),
        eq(pendingInvestmentAllocations.investmentRequestId, current.id),
        isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
      ),
    )
    .returning();

  let reversalMovementCount = 0;
  const unmatchedLegacyReversals = [...existingReversals];
  for (const allocation of releasedAllocations) {
    if (allocation.allocationType !== "cash") continue;
    if (!allocation.cashAccountId) {
      throw new Error(
        `cash allocation ${allocation.id} has no cash account`,
      );
    }

    const amount = D(allocation.amountBrlAtAllocation);
    if (amount.lte(0)) {
      throw new Error(
        `cash allocation ${allocation.id} has invalid amount ${allocation.amountBrlAtAllocation}`,
      );
    }

    // bankRef is used as an internal per-allocation idempotency key because
    // relatedEntityId must remain the investment_request id. The fallback
    // amount/account match supports a legacy reversal without that key.
    const reversalRef = `pending_investment_allocation:${allocation.id}`;
    const keyedReversalIndex = unmatchedLegacyReversals.findIndex(
      (movement) => movement.bankRef === reversalRef,
    );
    const legacyReversalIndex =
      keyedReversalIndex >= 0
        ? keyedReversalIndex
        : unmatchedLegacyReversals.findIndex(
            (movement) =>
              movement.bankRef === null &&
              movement.accountId === allocation.cashAccountId &&
              D(movement.amount).abs().eq(amount),
          );
    if (legacyReversalIndex >= 0) {
      unmatchedLegacyReversals.splice(legacyReversalIndex, 1);
      continue;
    }

    const [account] = await tx
      .select()
      .from(cashAccounts)
      .where(
        and(
          eq(cashAccounts.id, allocation.cashAccountId),
          eq(cashAccounts.productId, input.productId),
        ),
      )
      .limit(1);
    if (!account) {
      throw new Error(
        `cash account ${allocation.cashAccountId} not found for investment cancellation`,
      );
    }

    await tx.insert(cashMovements).values({
      productId: input.productId,
      accountId: account.id,
      amount: amount.negated().toFixed(2),
      reason: "investment_rejected_reversal",
      relatedEntityType: "investment_request",
      relatedEntityId: current.id,
      businessDate: releaseBusinessDate,
      bankRef: reversalRef,
      createdBy: input.actor,
    });
    await tx
      .update(cashAccounts)
      .set({
        currentBalance: D(account.currentBalance).minus(amount).toFixed(2),
      })
      .where(
        and(
          eq(cashAccounts.id, account.id),
          eq(cashAccounts.productId, input.productId),
        ),
      );
    reversalMovementCount += 1;
  }

  const [updated] = await tx
    .update(investmentRequests)
    .set({ status: "rejected" })
    .where(
      and(
        eq(investmentRequests.id, current.id),
        eq(investmentRequests.productId, input.productId),
      ),
    )
    .returning();

  if (!updated) {
    throw new Error("failed to reject investment request");
  }

  await tx.insert(auditEvents).values({
    actor: input.actor,
    entityType: "investment_request",
    entityId: current.id,
    action: "investment.rejected",
    before: current,
    after: updated,
    reason: input.reason ?? null,
  });

  return {
    id: updated.id,
    status: updated.status,
    releaseBusinessDate,
    releasedAllocationCount: releasedAllocations.length,
    reversalMovementCount,
  };
};