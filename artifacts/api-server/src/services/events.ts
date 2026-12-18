import {
  db,
  fxPartnerEvents,
  investmentRequests,
  redemptionRequests,
  unitLedger,
  cashAccounts,
  cashMovements,
  pendingInvestmentAllocations,
} from "@workspace/db";
import { classifyEventDates, D } from "@workspace/calc";
import { and, eq, sql } from "drizzle-orm";
import { loadCalendarMap } from "./calendar";
import { deriveUserPositionFromLedger, syncSnapshotFromLedger } from "./ledger";
import { lockProduct, lockProductDates, lockProductDate } from "./locks";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type EventInputDto = {
  productId: string;
  kind: "investment" | "redemption";
  source?: string;
  externalEventId: string;
  transactionId?: string | null;
  fxPartnerUserId: string;
  brlAmount?: string | null;
  units?: string | null;
  receivedAtUtc: string;
  rawPayload?: unknown;
};

export type EventDates = {
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  paymentBusinessDate: string;
};

export class DuplicateEventError extends Error {
  constructor(public readonly externalEventId: string) {
    super(`Duplicate event: ${externalEventId}`);
  }
}

export class InsufficientAvailableUnitsError extends Error {
  constructor(
    public readonly fxPartnerUserId: string,
    public readonly requested: string,
    public readonly available: string,
  ) {
    super(
      `Insufficient available units for ${fxPartnerUserId}: requested ${requested}, available ${available}`,
    );
  }
}

/**
 * Core financial persistence using a caller-supplied transaction.
 * Inserts fx_partner_event + investment_request (or redemption_request) and all
 * associated side-effects (cash movements, ledger blocks, allocations).
 *
 * The caller MUST hold at least the product-level advisory lock before calling.
 * This function acquires the date-level locks for all affected dates internally,
 * in lexicographic order, compatible with the closing engine lock order.
 *
 * Never opens a nested transaction — all writes land in the caller's tx.
 * Throws DuplicateEventError if a fx_partner_event with the same (productId, source,
 * externalEventId) already exists.
 */
export const persistEventWithDatesTx = async (
  tx: Tx,
  input: EventInputDto,
  dates: EventDates,
): Promise<typeof fxPartnerEvents.$inferSelect> => {
  const source = input.source ?? "manual";

  // Single-writer guarantee: lock every (product, date) this event will
  // affect so no closing can race against the event landing in the DB.
  const affectedDates =
    input.kind === "redemption"
      ? [dates.requestBusinessDate, dates.cotizationBusinessDate, dates.paymentBusinessDate]
      : [dates.requestBusinessDate, dates.cotizationBusinessDate];
  await lockProduct(tx, input.productId);
  await lockProductDates(tx, input.productId, affectedDates);

  const [existing] = await tx
    .select()
    .from(fxPartnerEvents)
    .where(
      and(
        eq(fxPartnerEvents.productId, input.productId),
        eq(fxPartnerEvents.source, source),
        eq(fxPartnerEvents.externalEventId, input.externalEventId),
      ),
    )
    .limit(1);
  if (existing) throw new DuplicateEventError(input.externalEventId);

  const [evt] = await tx
    .insert(fxPartnerEvents)
    .values({
      productId: input.productId,
      kind: input.kind,
      source,
      externalEventId: input.externalEventId,
      transactionId: input.transactionId ?? null,
      fxPartnerUserId: input.fxPartnerUserId,
      brlAmount: input.brlAmount ?? null,
      units: input.units ?? null,
      receivedAtUtc: new Date(input.receivedAtUtc),
      requestBusinessDate: dates.requestBusinessDate,
      cotizationBusinessDate: dates.cotizationBusinessDate,
      paymentBusinessDate: dates.paymentBusinessDate,
      rawPayload: (input.rawPayload as Record<string, unknown>) ?? null,
    })
    .returning();
  if (!evt) throw new Error("failed to insert event");

  if (input.kind === "investment") {
    if (!input.brlAmount) throw new Error("brlAmount required for investment");
    const [ir] = await tx
      .insert(investmentRequests)
      .values({
        eventId: evt.id,
        productId: input.productId,
        fxPartnerUserId: input.fxPartnerUserId,
        brlAmount: input.brlAmount,
        requestBusinessDate: dates.requestBusinessDate,
        cotizationBusinessDate: dates.cotizationBusinessDate,
        status: "pending_cotization",
      })
      .returning();
    if (!ir) throw new Error("failed to insert investment_request");

    // Find or create the bank cash account for this product.
    let bankAcct = (
      await tx
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.productId, input.productId), eq(cashAccounts.kind, "bank")))
        .limit(1)
    )[0];
    if (!bankAcct) {
      const [a] = await tx
        .insert(cashAccounts)
        .values({ productId: input.productId, name: "Main Bank", kind: "bank", currentBalance: "0" })
        .returning();
      if (!a) throw new Error("failed to insert bank cash account");
      bankAcct = a;
    }

    // Credit the bank account: physical cash has arrived.
    const brlAmt = D(input.brlAmount);
    await tx.insert(cashMovements).values({
      productId: input.productId,
      accountId: bankAcct.id,
      amount: brlAmt.toFixed(2),
      reason: "investment_received",
      relatedEntityType: "investment_request",
      relatedEntityId: ir.id,
      businessDate: dates.requestBusinessDate,
      createdBy: "system",
    });
    await tx
      .update(cashAccounts)
      .set({ currentBalance: D(bankAcct.currentBalance).plus(brlAmt).toFixed(2) })
      .where(eq(cashAccounts.id, bankAcct.id));

    // Create a pending cash allocation so the closing engine excludes this
    // cash from pre-batch economic NAV until the investment is cotized.
    // This protects existing cotistas from NAV dilution.
    await tx.insert(pendingInvestmentAllocations).values({
      productId: input.productId,
      investmentRequestId: ir.id,
      allocationType: "cash",
      cashAccountId: bankAcct.id,
      amountBrlAtAllocation: brlAmt.toFixed(2),
      createdAtBusinessDate: dates.requestBusinessDate,
      reason: "cash_received_pending_cotization",
    });
  } else {
    if (!input.units) throw new Error("units required for redemption");
    const requested = Number(input.units);

    // Concurrency control: take a transaction-scoped advisory lock keyed on
    // (productId, fxPartnerUserId) so two concurrent block attempts for the same
    // user serialize and cannot both pass the availability check.
    await tx.execute(sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${input.productId} || '|' || ${input.fxPartnerUserId}, 0)
      )
    `);

    // Source-of-truth check: derive available units from the ledger.
    // This naturally prevents double-blocking and over-blocking.
    const position = await deriveUserPositionFromLedger(tx, input.productId, input.fxPartnerUserId);
    if (position.outstanding <= 0) {
      throw new Error(`unknown fx-partner user ${input.fxPartnerUserId}`);
    }
    if (requested > position.available + 1e-9) {
      throw new InsufficientAvailableUnitsError(
        input.fxPartnerUserId,
        requested.toFixed(8),
        position.available.toFixed(8),
      );
    }

    await tx.insert(redemptionRequests).values({
      eventId: evt.id,
      productId: input.productId,
      fxPartnerUserId: input.fxPartnerUserId,
      unitsRequested: input.units,
      requestBusinessDate: dates.requestBusinessDate,
      cotizationBusinessDate: dates.cotizationBusinessDate,
      paymentBusinessDate: dates.paymentBusinessDate,
      status: "blocked",
    });
    // Append-only block movement: outstanding unchanged, blocked += units.
    await tx.insert(unitLedger).values({
      productId: input.productId,
      fxPartnerUserId: input.fxPartnerUserId,
      movementType: "block",
      unitsDeltaOutstanding: "0",
      unitsDeltaBlocked: input.units,
      businessDate: dates.requestBusinessDate,
      relatedEntityType: "redemption_request",
      relatedEntityId: evt.id,
      reason: "redemption_block",
      createdBy: "system",
    });
    // Refresh the derived cache.
    await syncSnapshotFromLedger(tx, input.productId, input.fxPartnerUserId);
  }

  return evt;
};

/**
 * Core financial persistence: inserts fx_partner_event + investment_request or
 * redemption_request using caller-supplied pre-computed dates. Used by both
 * the normal registration path and exception resolution (roll-forward).
 * Caller is responsible for acquiring necessary advisory locks before calling.
 *
 * Opens its own transaction. For use within an existing transaction, call
 * persistEventWithDatesTx(tx, input, dates) directly.
 */
export const persistEventWithDates = async (
  input: EventInputDto,
  dates: EventDates,
) => {
  return db.transaction(async (tx) => {
    return persistEventWithDatesTx(tx, input, dates);
  });
};

export const registerEvent = async (input: EventInputDto) => {
  const calendar = await loadCalendarMap();
  const dates = classifyEventDates(input.kind, input.receivedAtUtc, calendar);
  return persistEventWithDates(input, dates);
};

// Wrapper that adds the Phase 4 liquidity-plan side-effect (best-effort,
// post-commit) when a redemption event is registered. Keeps the core
// registerEvent transaction unchanged.
export const registerEventWithSideEffects = async (input: EventInputDto) => {
  const evt = await registerEvent(input);
  if (input.kind === "redemption") {
    try {
      const { refreshAllOpenPlans } = await import("./liquidity-planning");
      await refreshAllOpenPlans(input.productId, "system");
    } catch {
      /* best-effort; UI Atualizar button can recover */
    }
  }
  return evt;
};

/**
 * Cancel a redemption request BEFORE it cotizes. Appends an unblock movement
 * to the ledger (outstanding unchanged, blocked -= units) and marks the
 * redemption_request as cancelled. Safe to call only while status='blocked'.
 */
export const cancelRedemption = async (params: {
  productId: string;
  redemptionRequestId: string;
  businessDate: string;
  reason?: string;
}) => {
  return db.transaction(async (tx) => {
    // Lock the unblock business date so a closing for that date cannot run
    // while we mutate the redemption + ledger.
    await lockProductDate(tx, params.productId, params.businessDate);

    const [rr] = await tx
      .select()
      .from(redemptionRequests)
      .where(
        and(
          eq(redemptionRequests.id, params.redemptionRequestId),
          eq(redemptionRequests.productId, params.productId),
        ),
      )
      .limit(1);
    if (!rr) {
      throw new Error(
        `redemption_request ${params.redemptionRequestId} not found for product ${params.productId}`,
      );
    }
    if (rr.status !== "blocked") {
      throw new Error(`cannot cancel redemption in status ${rr.status}`);
    }

    // Same per-user advisory lock used by block to keep blocked-units math
    // serialized across concurrent block/cancel attempts.
    await tx.execute(sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${params.productId} || '|' || ${rr.fxPartnerUserId}, 0)
      )
    `);

    await tx
      .update(redemptionRequests)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(redemptionRequests.id, rr.id),
          eq(redemptionRequests.productId, params.productId),
        ),
      );

    await tx.insert(unitLedger).values({
      productId: params.productId,
      fxPartnerUserId: rr.fxPartnerUserId,
      movementType: "unblock",
      unitsDeltaOutstanding: "0",
      unitsDeltaBlocked: `-${rr.unitsRequested}`,
      businessDate: params.businessDate,
      relatedEntityType: "redemption_request",
      relatedEntityId: rr.id,
      reason: params.reason ?? "redemption_cancelled_before_cotization",
      createdBy: "system",
    });

    await syncSnapshotFromLedger(tx, params.productId, rr.fxPartnerUserId);
    return rr;
  });
};
