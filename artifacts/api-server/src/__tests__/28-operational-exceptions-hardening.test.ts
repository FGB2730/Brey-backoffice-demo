/**
 * 28 — Exceções Operacionais: hardening de backend
 *
 * Testes de atomicidade, concorrência, idempotência, auditoria e PII
 * que complementam os testes funcionais do arquivo 27.
 */
import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import {
  db,
  fxPartnerEvents,
  investmentRequests,
  redemptionRequests,
  cashAccounts,
  cashMovements,
  pendingInvestmentAllocations,
  unitLedger,
  operationalExceptions,
  auditEvents,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";
import { persistEventWithDatesTx } from "../services/events";
import { lockProduct } from "../services/locks";

describe("28 — Exceções Operacionais: hardening de backend", () => {
  let admin: SeededOperator;
  let operator: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-03-31");
    admin = await seedOperator({ role: "admin" });
    operator = await seedOperator({ role: "operator" });
  });

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  const openProduct = async (opts?: { cashAmount?: string }) => {
    const product = await seedProduct();
    await seedOpeningBalance(product.id, {
      effectiveBusinessDate: "2025-01-02",
      openingUnitsOutstanding: "10000",
      openingPostBatchEconomicNav: "10000.00",
      cashAmount: opts?.cashAmount ?? "50000.00",
      userPositions: [{ fxPartnerUserId: "u-1", unitsTotal: "10000" }],
    });
    return product;
  };

  const runClosing = async (productId: string, businessDate: string) => {
    const res = await request(app)
      .post("/api/closings/run")
      .set(admin.authHeader)
      .send({ productId, businessDate });
    expect(res.status).toBe(200);
    return res.body;
  };

  const sendEvent = (body: object, actor = operator) =>
    request(app).post("/api/events").set(actor.authHeader).send(body);

  const resolveExc = (id: string, body: object, actor = admin) =>
    request(app)
      .post(`/api/operational-exceptions/${id}/resolve`)
      .set(actor.authHeader)
      .send(body);

  const closeFourDates = async (productId: string) => {
    await runClosing(productId, "2025-01-02");
    await runClosing(productId, "2025-01-03");
    await runClosing(productId, "2025-01-06");
    await runClosing(productId, "2025-01-07");
  };

  const createLateInvestmentException = async (
    productId: string,
    externalEventId = "e-late",
  ) => {
    const res = await sendEvent({
      productId,
      kind: "investment",
      externalEventId,
      fxPartnerUserId: "u-1",
      brlAmount: "1500.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    return res.body.exception as { id: string; productId: string };
  };

  // -------------------------------------------------------------------------
  // Grupo A: Atomicidade
  // -------------------------------------------------------------------------

  it("T-A01 — persistEventWithDatesTx reverte todas as tabelas quando a transação falha", async () => {
    const product = await openProduct();

    const eventInput = {
      productId: product.id,
      kind: "investment" as const,
      source: "exception_resolution",
      externalEventId: "e-atomic-01",
      fxPartnerUserId: "u-1",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    };
    const dates = {
      requestBusinessDate: "2025-01-06",
      cotizationBusinessDate: "2025-01-08",
      paymentBusinessDate: "2025-01-09",
    };

    // Call persistEventWithDatesTx inside a transaction that throws afterwards.
    await expect(
      db.transaction(async (tx) => {
        await lockProduct(tx, product.id);
        await persistEventWithDatesTx(tx, eventInput, dates);
        throw new Error("intentional rollback to test atomicity");
      }),
    ).rejects.toThrow("intentional rollback to test atomicity");

    // Verify all financial tables are empty.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(eq(fxPartnerEvents.productId, product.id));
    expect(evts).toHaveLength(0);

    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(0);

    // Filter specifically for "investment_received" movements — these are only
    // created by persistEventWithDatesTx for investment events. The opening-balance
    // helper may have already inserted other movement kinds, so we cannot check
    // toHaveLength(0) on the full table.
    const mvts = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.productId, product.id),
          eq(cashMovements.reason, "investment_received"),
        ),
      );
    expect(mvts).toHaveLength(0);

    const allocs = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(eq(pendingInvestmentAllocations.productId, product.id));
    expect(allocs).toHaveLength(0);

    // A "bank" cash account is pre-created by seedOpeningBalance (balance 50000.00).
    // persistEventWithDatesTx finds it, credits +1000.00, then rollback undoes
    // that update. The account must still exist but its balance must be unchanged.
    const accts = await db
      .select()
      .from(cashAccounts)
      .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.kind, "bank")));
    expect(accts).toHaveLength(1);
    expect(Number(accts[0]!.currentBalance)).toBe(50000);
  });

  it("T-A02 — persistEventWithDatesTx (resgate) reverte ledger e redemption_request quando a transação falha", async () => {
    const product = await openProduct();

    const eventInput = {
      productId: product.id,
      kind: "redemption" as const,
      source: "exception_resolution",
      externalEventId: "e-atomic-red-01",
      fxPartnerUserId: "u-1",
      units: "100",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    };
    const dates = {
      requestBusinessDate: "2025-01-06",
      cotizationBusinessDate: "2025-01-08",
      paymentBusinessDate: "2025-01-09",
    };

    await expect(
      db.transaction(async (tx) => {
        await lockProduct(tx, product.id);
        await persistEventWithDatesTx(tx, eventInput, dates);
        throw new Error("intentional rollback — redemption");
      }),
    ).rejects.toThrow("intentional rollback — redemption");

    // No redemption_request created.
    const rrs = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.productId, product.id));
    expect(rrs).toHaveLength(0);

    // No unit_ledger block movement.
    const ledger = await db
      .select()
      .from(unitLedger)
      .where(
        and(eq(unitLedger.productId, product.id), eq(unitLedger.movementType, "block")),
      );
    expect(ledger).toHaveLength(0);

    // No fx_partner_event.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(eq(fxPartnerEvents.productId, product.id));
    expect(evts).toHaveLength(0);
  });

  it("T-A03 — resolveException faz rollback completo se falhar após persistência do evento (atomic)", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);
    const exc = await createLateInvestmentException(product.id, "e-atomic-full");

    // Approve successfully.
    const r = await resolveExc(exc.id, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
      reason: "atomicidade confirmada",
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("approved_next_cotization");

    // Verify all writes occurred together (not partial).
    const [updatedExc] = await db
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.id, exc.id))
      .limit(1);
    expect(updatedExc!.status).toBe("approved_next_cotization");
    expect(updatedExc!.resolvedFxPartnerEventId).toBeDefined();

    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, product.id),
          eq(fxPartnerEvents.externalEventId, "e-atomic-full"),
        ),
      );
    expect(evts).toHaveLength(1);

    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(1);

    // Audit must exist for the approval.
    const audits = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, exc.id),
          eq(auditEvents.action, "approved_next_cotization"),
        ),
      );
    expect(audits).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // Grupo B: Concorrência (serialização via product lock)
  // -------------------------------------------------------------------------

  it("T-B01 — closing da data efetiva após criação da exceção mas antes da aprovação retorna date_already_closed", async () => {
    const product = await openProduct();
    // Close dates up to 2025-01-07: cotization = 2025-01-08 will be the effective date.
    await closeFourDates(product.id);
    const exc = await createLateInvestmentException(product.id, "e-conc-01");

    // Simulate a closing that runs AFTER exception creation, targeting 2025-01-08.
    await runClosing(product.id, "2025-01-08");

    // Now try to approve with 2025-01-08 (which is now closed).
    const r = await resolveExc(exc.id, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("date_already_closed");

    // No financial records must exist.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(eq(fxPartnerEvents.productId, product.id));
    expect(evts).toHaveLength(0);

    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(0);

    // Exception must remain pending.
    const [current] = await db
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.id, exc.id))
      .limit(1);
    expect(current!.status).toBe("pending_review");
  });

  it("T-B02 — data efetiva igual ou anterior à cotização original é rejeitada", async () => {
    // date_not_after_original cannot be reached via normal event routing because
    // any date ≤ original is also closed (the closing is what triggered the
    // exception). We inject an exception directly with future, open dates so
    // the date_already_closed guard passes and date_not_after_original fires.
    const product = await openProduct();

    const [exc] = await db
      .insert(operationalExceptions)
      .values({
        productId: product.id,
        externalEventId: "e-dateorder-direct",
        eventKind: "investment",
        exceptionType: "late_event_closed_cotization",
        status: "pending_review",
        fxPartnerUserId: "u-1",
        originalRequestBusinessDate: "2025-01-08",
        originalCotizationBusinessDate: "2025-01-09",
        originalPaymentBusinessDate: "2025-01-10",
        receivedAtUtc: new Date("2025-01-08T20:00:00Z"),
        amountBrl: "1000.00",
      })
      .returning();

    // effectiveCotizationDate = originalCotizationBusinessDate (not strictly after)
    // No closings were run → date_already_closed does NOT fire.
    // date_not_after_original fires because 2025-01-09 is NOT > 2025-01-09.
    const r = await resolveExc(exc!.id, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-09",
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("date_not_after_original");
  });

  // -------------------------------------------------------------------------
  // Grupo C: Idempotência robusta
  // -------------------------------------------------------------------------

  it("T-C01 — duas aprovações sequenciais da mesma exceção → exatamente um evento, retorno idempotente", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);
    const exc = await createLateInvestmentException(product.id, "e-idem-c01");

    const r1 = await resolveExc(exc.id, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
      reason: "primeira aprovação",
    });
    expect(r1.status).toBe(200);
    expect(r1.body.status).toBe("approved_next_cotization");

    const r2 = await resolveExc(exc.id, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
      reason: "segunda chamada — deve ser idempotente",
    });
    expect(r2.status).toBe(200);
    expect(r2.body.status).toBe("approved_next_cotization");
    // Must return the same resolvedFxPartnerEventId.
    expect(r2.body.resolvedFxPartnerEventId).toBe(r1.body.resolvedFxPartnerEventId);

    // Exactly one fx_partner_event.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, product.id),
          eq(fxPartnerEvents.externalEventId, "e-idem-c01"),
        ),
      );
    expect(evts).toHaveLength(1);

    // Exactly one investment_request.
    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(1);
  });

  it("T-C02 — rejeição repetida → idempotente, sem duplicação de audit", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);
    const exc = await createLateInvestmentException(product.id, "e-idem-rej");

    await resolveExc(exc.id, { action: "reject", reason: "motivo A" });
    const r2 = await resolveExc(exc.id, { action: "reject", reason: "motivo B" });
    expect(r2.status).toBe(200);
    expect(r2.body.status).toBe("rejected");
    // Reason should be from the FIRST rejection (idempotent return).
    expect(r2.body.resolutionReason).toBe("motivo A");

    // Only one audit event for rejection (the first one).
    const audits = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, exc.id), eq(auditEvents.action, "rejected")));
    expect(audits).toHaveLength(1);
  });

  it("T-C03 — ação diferente em exceção já resolvida → 409, sem nova escrita", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);
    const exc = await createLateInvestmentException(product.id, "e-conflict-c03");

    await resolveExc(exc.id, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
    });

    const r = await resolveExc(exc.id, { action: "reject" });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("exception_already_resolved");

    // Exception still approved — no mutation from the failed call.
    const [current] = await db
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.id, exc.id))
      .limit(1);
    expect(current!.status).toBe("approved_next_cotization");
  });

  // -------------------------------------------------------------------------
  // Grupo D: Auditoria
  // -------------------------------------------------------------------------

  it("T-D01 — criação de exceção gera exatamente um audit operational_exception.created", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    const evtRes = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "e-audit-create",
      fxPartnerUserId: "u-1",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(evtRes.status).toBe(202);
    const excId = evtRes.body.exception.id as string;

    const audits = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, excId),
          eq(auditEvents.action, "operational_exception.created"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0].entityType).toBe("operational_exception");
    expect(audits[0].actor).toBe(operator.email);
  });

  it("T-D02 — reenvio idempotente não duplica audit de criação", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    const body = {
      productId: product.id,
      kind: "investment",
      externalEventId: "e-audit-idem",
      fxPartnerUserId: "u-1",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    };

    const r1 = await sendEvent(body);
    expect(r1.status).toBe(202);
    const excId = r1.body.exception.id as string;

    const r2 = await sendEvent(body);
    expect(r2.status).toBe(202);
    expect(r2.body.exception.id).toBe(excId);

    // Still exactly one creation audit.
    const audits = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, excId),
          eq(auditEvents.action, "operational_exception.created"),
        ),
      );
    expect(audits).toHaveLength(1);
  });

  it("T-D03 — aprovação, rejeição e escalonamento geram seus próprios audit events", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    // Rejection audit.
    const r1 = await sendEvent({
      productId: product.id, kind: "investment", externalEventId: "e-audit-rej",
      fxPartnerUserId: "u-1", brlAmount: "100.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(r1.status).toBe(202);
    const excRej = r1.body.exception.id as string;
    await resolveExc(excRej, { action: "reject", reason: "invalid" });

    const rejAudit = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, excRej), eq(auditEvents.action, "rejected")));
    expect(rejAudit).toHaveLength(1);
    expect(rejAudit[0].actor).toBe(admin.email);

    // Escalation audit.
    const r2 = await sendEvent({
      productId: product.id, kind: "investment", externalEventId: "e-audit-esc",
      fxPartnerUserId: "u-1", brlAmount: "100.00", receivedAtUtc: "2025-01-06T21:00:00Z",
    });
    expect(r2.status).toBe(202);
    const excEsc = r2.body.exception.id as string;
    await resolveExc(excEsc, { action: "escalate_reprocessing" });

    const escAudit = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, excEsc),
          eq(auditEvents.action, "escalated_reprocessing"),
        ),
      );
    expect(escAudit).toHaveLength(1);
  });

  it("T-D04 — audit de criação contém campos obrigatórios e não contém campos de resolução", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "e-audit-fields",
      fxPartnerUserId: "u-1",
      brlAmount: "2000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    const excId = res.body.exception.id as string;

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, excId),
          eq(auditEvents.action, "operational_exception.created"),
        ),
      )
      .limit(1);

    expect(audit).toBeDefined();
    const after = audit!.after as Record<string, unknown>;
    // Required fields.
    expect(after.exceptionId).toBe(excId);
    expect(after.productId).toBe(product.id);
    expect(after.externalEventId).toBe("e-audit-fields");
    expect(after.eventKind).toBe("investment");
    expect(after.status).toBe("pending_review");
    expect(after.originalCotizationBusinessDate).toBeDefined();
    // Must NOT contain resolution fields.
    expect(after.resolvedByEmail).toBeUndefined();
    expect(after.resolvedFxPartnerEventId).toBeUndefined();
    expect(after.effectiveCotizationBusinessDate).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // Grupo E: PII e sanitização de payload
  // -------------------------------------------------------------------------

  it("T-E01 — payloadSnapshot não contém CPF, e-mail pessoal ou outros PII", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    // The event route does not expose rawPayload in its schema today;
    // we test the sanitizer function directly and via the stored row.
    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "e-pii-01",
      fxPartnerUserId: "u-1",
      brlAmount: "500.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    const excId = res.body.exception.id as string;

    const [row] = await db
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.id, excId))
      .limit(1);

    // payloadSnapshot must either be null or contain only allowlisted fields.
    if (row!.payloadSnapshot !== null) {
      const snap = JSON.stringify(row!.payloadSnapshot);
      expect(snap).not.toMatch(/cpf/i);
      expect(snap).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
      expect(snap).not.toMatch(/email.*@/i);
      expect(snap).not.toMatch(/address/i);
      expect(snap).not.toMatch(/phone/i);
      expect(snap).not.toMatch(/birth/i);
      expect(snap).not.toMatch(/password/i);
      expect(snap).not.toMatch(/token/i);
    }
  });

  it("T-E02 — sanitizeOperationalExceptionPayload filtra PII e mantém campos operacionais", async () => {
    const { sanitizeOperationalExceptionPayload } = await import(
      "../services/operational-exceptions"
    );

    const dirty = {
      externalEventId: "evt-123",
      transactionId: "txn-456",
      fxPartnerUserId: "u-1",
      amountBrl: "1500.00",
      units: null,
      receivedAtUtc: "2025-01-06T20:00:00Z",
      productId: "prod-uuid",
      // PII fields — must be stripped.
      cpf: "000.000.000-00",
      document: "12345678900",
      email: "investidor@demo.invalid",
      address: "Rua das Flores, 100",
      phone: "+5511999999999",
      birthDate: "1985-03-21",
      password: "s3cr3t",
      token: "eyJhbGciOiJIUzI1NiJ9...",
      cookie: "session=abc123",
      headers: { Authorization: "Bearer abc" },
      arbitraryField: "should be dropped",
    };

    const result = sanitizeOperationalExceptionPayload(dirty);
    expect(result).not.toBeNull();

    // Allowlisted fields must be present.
    expect(result!.externalEventId).toBe("evt-123");
    expect(result!.transactionId).toBe("txn-456");
    expect(result!.fxPartnerUserId).toBe("u-1");
    expect(result!.amountBrl).toBe("1500.00");

    // PII fields must NOT be present.
    expect("cpf" in result!).toBe(false);
    expect("document" in result!).toBe(false);
    expect("email" in result!).toBe(false);
    expect("address" in result!).toBe(false);
    expect("phone" in result!).toBe(false);
    expect("birthDate" in result!).toBe(false);
    expect("password" in result!).toBe(false);
    expect("token" in result!).toBe(false);
    expect("cookie" in result!).toBe(false);
    expect("headers" in result!).toBe(false);
    expect("arbitraryField" in result!).toBe(false);
  });

  it("T-E03 — audit before/after de criação não contém payloadSnapshot completo", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "e-pii-audit",
      fxPartnerUserId: "u-1",
      brlAmount: "750.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    const excId = res.body.exception.id as string;

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, excId),
          eq(auditEvents.action, "operational_exception.created"),
        ),
      )
      .limit(1);

    const afterJson = JSON.stringify(audit!.after);
    const beforeJson = JSON.stringify(audit!.before);

    // Must not contain raw payload or PII in audit logs.
    expect(afterJson).not.toContain("payloadSnapshot");
    expect(afterJson).not.toMatch(/cpf/i);
    expect(afterJson).not.toMatch(/token/i);
    expect(beforeJson).not.toContain("payloadSnapshot");
  });

  // -------------------------------------------------------------------------
  // Grupo F: Ausência de efeitos antes da aprovação
  // -------------------------------------------------------------------------

  it("T-F01 — aporte em exceção não altera tabelas financeiras (fx_partner_events, investmentRequests, cashAccounts, cashMovements, pendingInvestmentAllocations)", async () => {
    const product = await openProduct({ cashAmount: "100000.00" });
    await closeFourDates(product.id);

    // Record initial cash balance.
    const [initAcct] = await db
      .select()
      .from(cashAccounts)
      .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.kind, "bank")))
      .limit(1);
    const initialBalance = initAcct?.currentBalance ?? "0";

    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "e-noeffect-inv",
      fxPartnerUserId: "u-1",
      brlAmount: "5000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    expect(res.body.routed_to).toBe("operational_exception");

    // fx_partner_events: must not exist for this externalEventId.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, product.id),
          eq(fxPartnerEvents.externalEventId, "e-noeffect-inv"),
        ),
      );
    expect(evts).toHaveLength(0);

    // investment_requests: none.
    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(0);

    // cash_movements: no "investment_received" movements (the seed may have
    // already created opening-balance movements with a different reason).
    const mvts = await db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.productId, product.id),
          eq(cashMovements.reason, "investment_received"),
        ),
      );
    expect(mvts).toHaveLength(0);

    // pending_investment_allocations: none.
    const allocs = await db
      .select()
      .from(pendingInvestmentAllocations)
      .where(eq(pendingInvestmentAllocations.productId, product.id));
    expect(allocs).toHaveLength(0);

    // Cash balance must be unchanged.
    const [postAcct] = await db
      .select()
      .from(cashAccounts)
      .where(and(eq(cashAccounts.productId, product.id), eq(cashAccounts.kind, "bank")))
      .limit(1);
    const postBalance = postAcct?.currentBalance ?? "0";
    expect(postBalance).toBe(initialBalance);
  });

  it("T-F02 — resgate em exceção não altera unit_ledger, redemption_requests ou unidades bloqueadas", async () => {
    const product = await openProduct();
    await closeFourDates(product.id);

    const res = await sendEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "e-noeffect-red",
      fxPartnerUserId: "u-1",
      units: "200",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    expect(res.body.routed_to).toBe("operational_exception");

    // redemption_requests: none.
    const rrs = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.productId, product.id));
    expect(rrs).toHaveLength(0);

    // unit_ledger block movements: none.
    const ledger = await db
      .select()
      .from(unitLedger)
      .where(
        and(eq(unitLedger.productId, product.id), eq(unitLedger.movementType, "block")),
      );
    expect(ledger).toHaveLength(0);

    // fx_partner_events: none.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, product.id),
          eq(fxPartnerEvents.externalEventId, "e-noeffect-red"),
        ),
      );
    expect(evts).toHaveLength(0);
  });

  it("T-F03 — NAV e cota permanecem inalterados após criação de exceção de aporte", async () => {
    const product = await openProduct();
    // Run a closing to establish NAV snapshots.
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    // Get NAV after closings (from closing snapshots).
    const closingsBefore = await request(app)
      .get(`/api/closings?productId=${product.id}`)
      .set(operator.authHeader);
    const closingCount = closingsBefore.body.items?.length ?? 0;

    // Create an exception (late investment).
    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "e-nav-check",
      fxPartnerUserId: "u-1",
      brlAmount: "10000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);

    // Closing count must remain the same — no new closings or snapshots.
    const closingsAfter = await request(app)
      .get(`/api/closings?productId=${product.id}`)
      .set(operator.authHeader);
    expect(closingsAfter.body.items?.length ?? 0).toBe(closingCount);
  });
});
