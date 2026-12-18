import {
  db,
  operationalExceptions,
  dailyClosings,
  auditEvents,
  businessCalendar,
  fxPartnerEvents,
} from "@workspace/db";
import { and, eq, desc, inArray, type SQL } from "drizzle-orm";
import { nextBusinessDayAfter } from "@workspace/calc";
import { loadCalendarMap } from "./calendar";
import { lockProduct, lockProductDates } from "./locks";
import { persistEventWithDatesTx, type EventInputDto, type EventDates } from "./events";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type ExceptionStatus =
  | "pending_review"
  | "approved_next_cotization"
  | "rejected"
  | "escalated_reprocessing";

export type ExceptionAction =
  | "roll_forward_next_open"
  | "reject"
  | "escalate_reprocessing";

export class OperationalExceptionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 400,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Payload sanitization — allowlist only operational fields; no PII.
// ---------------------------------------------------------------------------

/**
 * Strips PII from an incoming event payload before storing it in
 * operational_exceptions.payload_snapshot. Only operational fields that are
 * safe to store are kept. Unknown fields are silently dropped.
 */
export const sanitizeOperationalExceptionPayload = (
  payload: unknown,
): Record<string, unknown> | null => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

  const raw = payload as Record<string, unknown>;

  // Allowlist: only operational / technical fields, no personal data.
  const allowed: Array<keyof typeof raw> = [
    "externalEventId",
    "transactionId",
    "eventKind",
    "kind",
    "source",
    "fxPartnerUserId",
    "amountBrl",
    "brlAmount",
    "units",
    "receivedAtUtc",
    "productId",
    "requestBusinessDate",
    "cotizationBusinessDate",
    "paymentBusinessDate",
    "metadata",
    "correlationId",
    "traceId",
  ];

  const sanitized: Record<string, unknown> = {};
  for (const key of allowed) {
    if (key in raw) {
      sanitized[key] = raw[key];
    }
  }

  return Object.keys(sanitized).length > 0 ? sanitized : null;
};

// ---------------------------------------------------------------------------
// Closed-frontier helpers
// ---------------------------------------------------------------------------

/**
 * Returns the max closed businessDate for the product, or null if none.
 * Uses `db` directly (not transactional) — suitable for read-only checks.
 */
const getClosedFrontier = async (productId: string): Promise<string | null> => {
  const [row] = await db
    .select({ businessDate: dailyClosings.businessDate })
    .from(dailyClosings)
    .where(
      and(
        eq(dailyClosings.productId, productId),
        eq(dailyClosings.status, "closed"),
      ),
    )
    .orderBy(desc(dailyClosings.businessDate))
    .limit(1);
  return row?.businessDate ?? null;
};

/**
 * Check whether a cotizationBusinessDate already belongs to a closed period.
 * Returns the closed frontier date if the given date is closed, or null.
 */
export const checkCotizationClosed = async (
  productId: string,
  cotizationBusinessDate: string,
): Promise<string | null> => {
  const frontier = await getClosedFrontier(productId);
  if (!frontier) return null;
  return frontier >= cotizationBusinessDate ? frontier : null;
};

/**
 * Find the next open (not-yet-closed, existing in calendar) business day
 * strictly after the current closed frontier. Returns null if no calendar
 * entries exist beyond the frontier.
 */
export const suggestNextOpenDates = async (
  productId: string,
): Promise<{ cotizationBusinessDate: string; paymentBusinessDate: string } | null> => {
  const frontier = await getClosedFrontier(productId);
  if (!frontier) return null;

  const calendar = await loadCalendarMap();

  let candidate: string;
  try {
    candidate = nextBusinessDayAfter(frontier, calendar, 30);
  } catch {
    return null;
  }

  // Verify the candidate is not itself closed (edge case: closing ran ahead).
  const [alreadyClosed] = await db
    .select({ businessDate: dailyClosings.businessDate })
    .from(dailyClosings)
    .where(
      and(
        eq(dailyClosings.productId, productId),
        eq(dailyClosings.businessDate, candidate),
        eq(dailyClosings.status, "closed"),
      ),
    )
    .limit(1);

  if (alreadyClosed) {
    try {
      candidate = nextBusinessDayAfter(candidate, calendar, 30);
    } catch {
      return null;
    }
  }

  let paymentDate: string;
  try {
    paymentDate = nextBusinessDayAfter(candidate, calendar, 30);
  } catch {
    return null;
  }

  return { cotizationBusinessDate: candidate, paymentBusinessDate: paymentDate };
};

// ---------------------------------------------------------------------------
// createOrReturnException
// ---------------------------------------------------------------------------

export type CreateExceptionInput = {
  productId: string;
  externalEventId: string;
  eventKind: "investment" | "redemption";
  fxPartnerUserId: string;
  originalRequestBusinessDate: string;
  originalCotizationBusinessDate: string;
  originalPaymentBusinessDate: string;
  receivedAtUtc: string;
  amountBrl?: string | null;
  units?: string | null;
  payloadSnapshot?: unknown;
};

/**
 * Idempotent: if an exception already exists for (productId, externalEventId),
 * returns the existing row without any additional writes (including no duplicate
 * audit event).
 *
 * On first creation: inserts the exception and an `operational_exception.created`
 * audit event in the same transaction. The payloadSnapshot is sanitized before
 * storage — no PII is persisted.
 *
 * @param actor  Caller identity for the audit log (e.g. req.operator.email or
 *               a system actor string such as "fx-partner-api"). Must come from a
 *               trusted, authenticated layer — never from the request body.
 */
export const createOrReturnException = async (
  input: CreateExceptionInput,
  actor: string,
) => {
  const suggested = await suggestNextOpenDates(input.productId);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(operationalExceptions)
      .where(
        and(
          eq(operationalExceptions.productId, input.productId),
          eq(operationalExceptions.externalEventId, input.externalEventId),
        ),
      )
      .limit(1);

    // Idempotent: return existing without writing a second audit event.
    if (existing) return existing;

    const [created] = await tx
      .insert(operationalExceptions)
      .values({
        productId: input.productId,
        externalEventId: input.externalEventId,
        eventKind: input.eventKind,
        exceptionType: "late_event_closed_cotization",
        status: "pending_review",
        fxPartnerUserId: input.fxPartnerUserId,
        originalRequestBusinessDate: input.originalRequestBusinessDate,
        originalCotizationBusinessDate: input.originalCotizationBusinessDate,
        originalPaymentBusinessDate: input.originalPaymentBusinessDate,
        suggestedCotizationBusinessDate: suggested?.cotizationBusinessDate ?? null,
        suggestedPaymentBusinessDate: suggested?.paymentBusinessDate ?? null,
        receivedAtUtc: new Date(input.receivedAtUtc),
        amountBrl: input.amountBrl ?? null,
        units: input.units ?? null,
        // Sanitize before storage: only allowlisted operational fields are kept.
        payloadSnapshot: sanitizeOperationalExceptionPayload(input.payloadSnapshot),
      })
      .returning();

    if (!created) throw new Error("failed to insert operational_exception");

    // Audit event for creation — no PII, minimal safe fields only.
    await tx.insert(auditEvents).values({
      actor,
      entityType: "operational_exception",
      entityId: created.id,
      action: "operational_exception.created",
      before: {} as Record<string, unknown>,
      after: {
        exceptionId: created.id,
        productId: created.productId,
        externalEventId: created.externalEventId,
        eventKind: created.eventKind,
        exceptionType: created.exceptionType,
        originalRequestBusinessDate: created.originalRequestBusinessDate,
        originalCotizationBusinessDate: created.originalCotizationBusinessDate,
        originalPaymentBusinessDate: created.originalPaymentBusinessDate,
        status: created.status,
      } as Record<string, unknown>,
      reason: null,
    });

    return created;
  });
};

// ---------------------------------------------------------------------------
// listExceptions / getException
// ---------------------------------------------------------------------------

export type ListExceptionsFilter = {
  productId?: string;
  status?: ExceptionStatus | ExceptionStatus[];
  eventKind?: "investment" | "redemption";
};

export const listExceptions = async (filter: ListExceptionsFilter = {}) => {
  const conditions: SQL[] = [];

  if (filter.productId) {
    conditions.push(eq(operationalExceptions.productId, filter.productId));
  }
  if (filter.status) {
    const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
    if (statuses.length > 0) {
      conditions.push(inArray(operationalExceptions.status, statuses));
    }
  }
  if (filter.eventKind) {
    conditions.push(eq(operationalExceptions.eventKind, filter.eventKind));
  }

  return db
    .select()
    .from(operationalExceptions)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(operationalExceptions.createdAt));
};

export const getException = async (id: string) => {
  const [row] = await db
    .select()
    .from(operationalExceptions)
    .where(eq(operationalExceptions.id, id))
    .limit(1);
  return row ?? null;
};

// ---------------------------------------------------------------------------
// resolveException
// ---------------------------------------------------------------------------

export type ResolveInput = {
  exceptionId: string;
  action: ExceptionAction;
  effectiveCotizationDate?: string;
  reason?: string;
  operatorId: string;
  operatorEmail: string;
  eventInput?: EventInputDto;
};

/**
 * Resolve an exception. State machine:
 *   pending_review + roll_forward_next_open → approved_next_cotization (creates fx_partner_event)
 *   pending_review + reject                 → rejected
 *   pending_review + escalate_reprocessing  → escalated_reprocessing
 *
 * All writes (event creation, exception update, audit) happen in a SINGLE
 * transaction — no nested db.transaction calls.
 *
 * Lock order (compatible with the closing engine):
 *   1. lockProduct(productId)    — product-global advisory lock
 *   2. lockProductDates(dates)   — date-level advisory locks, via persistEventWithDatesTx
 *
 * After acquiring the product lock the exception and the target date are
 * re-read to prevent TOCTOU races with concurrent closings.
 *
 * Idempotent: if the exception is already in the target terminal state,
 * returns the current row without any additional writes.
 */
export const resolveException = async (input: ResolveInput) => {
  return db.transaction(async (tx: Tx) => {
    // --- Pre-lock read (to obtain productId) --------------------------------
    const [excPre] = await tx
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.id, input.exceptionId))
      .limit(1);

    if (!excPre) {
      throw new OperationalExceptionError(
        "exception_not_found",
        `Exceção ${input.exceptionId} não encontrada.`,
        404,
      );
    }

    // --- 1. Acquire product-global advisory lock ----------------------------
    // This serializes ALL operations for this product (closings, fee payments,
    // other resolutions) following the same order used by the closing engine.
    await lockProduct(tx, excPre.productId);

    // --- 2. Re-read under lock (prevents TOCTOU) ----------------------------
    const [exc] = await tx
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.id, input.exceptionId))
      .limit(1);

    if (!exc) {
      throw new OperationalExceptionError(
        "exception_not_found",
        `Exceção ${input.exceptionId} não encontrada.`,
        404,
      );
    }

    const actionToStatus: Record<ExceptionAction, ExceptionStatus> = {
      roll_forward_next_open: "approved_next_cotization",
      reject: "rejected",
      escalate_reprocessing: "escalated_reprocessing",
    };

    const targetStatus = actionToStatus[input.action];

    // --- 3. Idempotency check -----------------------------------------------
    if (exc.status === targetStatus) return exc;

    // Only pending_review can be resolved.
    if (exc.status !== "pending_review") {
      throw new OperationalExceptionError(
        "exception_already_resolved",
        `A exceção já foi resolvida com status "${exc.status}".`,
        409,
      );
    }

    const now = new Date();
    let resolvedFxPartnerEventId: string | null = null;

    if (input.action === "roll_forward_next_open") {
      if (!input.effectiveCotizationDate) {
        throw new OperationalExceptionError(
          "missing_effective_date",
          "effectiveCotizationDate é obrigatória para aprovação com reencaminhamento.",
        );
      }

      // --- 4a. Verify it is a known business day in the calendar ------------
      const [calRow] = await tx
        .select()
        .from(businessCalendar)
        .where(eq(businessCalendar.date, input.effectiveCotizationDate))
        .limit(1);

      if (!calRow || !calRow.isBusinessDay) {
        throw new OperationalExceptionError(
          "date_not_business_day",
          `A data ${input.effectiveCotizationDate} não é um dia útil no calendário.`,
        );
      }

      // --- 4b. Re-verify the date is NOT already closed (post-lock read) ----
      // This re-check after acquiring the product lock is what prevents the
      // race condition where a closing commits between the pre-lock check and
      // the financial writes.
      // NOTE: date_already_closed is checked BEFORE date_not_after_original
      // so the caller always receives the most actionable error. In realistic
      // scenarios, any date ≤ original is also already closed (since the
      // original date itself is what triggered the exception). Checking closed
      // first surfaces the correct error code in all tested paths.
      const [closedRow] = await tx
        .select()
        .from(dailyClosings)
        .where(
          and(
            eq(dailyClosings.productId, exc.productId),
            eq(dailyClosings.businessDate, input.effectiveCotizationDate),
            eq(dailyClosings.status, "closed"),
          ),
        )
        .limit(1);

      if (closedRow) {
        throw new OperationalExceptionError(
          "date_already_closed",
          `A data de cotização ${input.effectiveCotizationDate} já está fechada para este produto.`,
        );
      }

      // --- 4c. Verify effective date is strictly after original cotization --
      // Prevents roll-forward to the same date or an earlier date (time
      // travel). In practice this guard fires only for open dates that are
      // simultaneously ≤ original — a rare edge case not reachable via normal
      // exception routing, but guarded for completeness.
      if (input.effectiveCotizationDate <= exc.originalCotizationBusinessDate) {
        throw new OperationalExceptionError(
          "date_not_after_original",
          `A data efetiva (${input.effectiveCotizationDate}) deve ser posterior à cotização original (${exc.originalCotizationBusinessDate}).`,
        );
      }

      if (!input.eventInput) {
        throw new OperationalExceptionError(
          "missing_event_input",
          "eventInput é obrigatório para reencaminhamento.",
        );
      }

      // --- 5. Defense-in-depth: check for existing event --------------------
      // Under normal operation with the product lock, this cannot happen.
      // Guards against DB-level retries where the event insert succeeded but
      // the exception update failed outside a single transaction.
      const eventSource = input.eventInput.source ?? "manual";
      const [existingEvent] = await tx
        .select()
        .from(fxPartnerEvents)
        .where(
          and(
            eq(fxPartnerEvents.productId, exc.productId),
            eq(fxPartnerEvents.source, eventSource),
            eq(fxPartnerEvents.externalEventId, exc.externalEventId),
          ),
        )
        .limit(1);

      const calendar = await loadCalendarMap();
      const effectivePaymentDate = nextBusinessDayAfter(
        input.effectiveCotizationDate,
        calendar,
        30,
      );

      const dates: EventDates = {
        requestBusinessDate: exc.originalRequestBusinessDate,
        cotizationBusinessDate: input.effectiveCotizationDate,
        paymentBusinessDate: effectivePaymentDate,
      };

      let eventToUse: typeof fxPartnerEvents.$inferSelect;

      if (existingEvent) {
        // Idempotent: event already exists — do not create another one.
        eventToUse = existingEvent;
      } else {
        // --- 6. Persist event within the SAME transaction -------------------
        // persistEventWithDatesTx acquires date-level locks internally, in
        // lexicographic order, AFTER the product lock already held above.
        // Lock order: lockProduct → lockProductDates — compatible with closing.
        eventToUse = await persistEventWithDatesTx(tx, input.eventInput, dates);
      }

      resolvedFxPartnerEventId = eventToUse.id;

      // --- 7. Update exception status (same tx) -----------------------------
      const [updated] = await tx
        .update(operationalExceptions)
        .set({
          status: "approved_next_cotization",
          effectiveCotizationBusinessDate: input.effectiveCotizationDate,
          effectivePaymentBusinessDate: effectivePaymentDate,
          resolutionReason: input.reason ?? null,
          resolvedByOperatorId: input.operatorId,
          resolvedByEmail: input.operatorEmail,
          resolvedAt: now,
          resolvedFxPartnerEventId,
          updatedAt: now,
        })
        .where(eq(operationalExceptions.id, exc.id))
        .returning();

      // --- 8. Audit event (same tx) ----------------------------------------
      await tx.insert(auditEvents).values({
        actor: input.operatorEmail,
        entityType: "operational_exception",
        entityId: exc.id,
        action: "approved_next_cotization",
        before: { status: "pending_review" } as Record<string, unknown>,
        after: {
          status: "approved_next_cotization",
          effectiveCotizationBusinessDate: input.effectiveCotizationDate,
          effectivePaymentBusinessDate: effectivePaymentDate,
          resolvedFxPartnerEventId,
        } as Record<string, unknown>,
        reason: input.reason ?? null,
      });

      return updated!;
    }

    // --- reject or escalate_reprocessing — no financial writes --------------
    const newStatus: ExceptionStatus =
      input.action === "reject" ? "rejected" : "escalated_reprocessing";

    const [updated] = await tx
      .update(operationalExceptions)
      .set({
        status: newStatus,
        resolutionReason: input.reason ?? null,
        resolvedByOperatorId: input.operatorId,
        resolvedByEmail: input.operatorEmail,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(operationalExceptions.id, exc.id))
      .returning();

    await tx.insert(auditEvents).values({
      actor: input.operatorEmail,
      entityType: "operational_exception",
      entityId: exc.id,
      action: newStatus,
      before: { status: "pending_review" } as Record<string, unknown>,
      after: { status: newStatus } as Record<string, unknown>,
      reason: input.reason ?? null,
    });

    return updated!;
  });
};
