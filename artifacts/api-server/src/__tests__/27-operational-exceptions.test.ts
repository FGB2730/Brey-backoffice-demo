import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { db, fxPartnerEvents, investmentRequests, redemptionRequests, operationalExceptions } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { truncateAll, seedCalendar, seedProduct, seedOpeningBalance } from "./helpers";
import { installTestAuthResolver, seedOperator, type SeededOperator } from "./auth-helpers";

describe("27 — Exceções Operacionais: evento tardio com data de cotização fechada", () => {
  let admin: SeededOperator;
  let operator: SeededOperator;
  let viewer: SeededOperator;

  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
    await seedCalendar("2025-01-01", "2025-03-31");
    admin = await seedOperator({ role: "admin" });
    operator = await seedOperator({ role: "operator" });
    viewer = await seedOperator({ role: "viewer" });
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

  const listExceptions = (productId: string, actor = operator) =>
    request(app)
      .get(`/api/operational-exceptions?productId=${productId}`)
      .set(actor.authHeader);

  const getExc = (id: string, actor = operator) =>
    request(app).get(`/api/operational-exceptions/${id}`).set(actor.authHeader);

  const resolveExc = (id: string, body: object, actor = admin) =>
    request(app)
      .post(`/api/operational-exceptions/${id}/resolve`)
      .set(actor.authHeader)
      .send(body);

  // -------------------------------------------------------------------------
  // T01: Evento com data de cotização aberta → aceito normalmente (201)
  // -------------------------------------------------------------------------
  it("T01 — evento com cotização em data aberta é aceito com 201", async () => {
    const product = await openProduct();
    // No closings: cotization date will be open.
    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-open-1",
      fxPartnerUserId: "u-1",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-06T14:00:00Z",
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.status).toBe("pending");
  });

  // -------------------------------------------------------------------------
  // T02: Evento com cotização em data fechada → 202 + exceção criada
  // -------------------------------------------------------------------------
  it("T02 — evento com cotização fechada retorna 202 e cria exceção", async () => {
    const product = await openProduct();
    // Close 2025-01-07 (the cotization date for an event received on 2025-01-06).
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    // Event received on 2025-01-07 would cotize on 2025-01-08 (next BD after request)
    // Let's use a date that cotizes on 2025-01-07 — received on 2025-01-06 BRT.
    // classifyEventDates: requestBD = 2025-01-06, cotizationBD = 2025-01-07.
    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-late-1",
      fxPartnerUserId: "u-1",
      brlAmount: "2500.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    expect(res.body.routed_to).toBe("operational_exception");
    expect(res.body.exception).toBeDefined();
    expect(res.body.exception.status).toBe("pending_review");
    expect(res.body.exception.eventKind).toBe("investment");

    // Must NOT create fx_partner_event for this event.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, product.id),
          eq(fxPartnerEvents.externalEventId, "evt-late-1"),
        ),
      );
    expect(evts).toHaveLength(0);

    // Must NOT create investment_request.
    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // T03: Repetição da mesma chamada → 202 idempotente (mesma exceção retornada)
  // -------------------------------------------------------------------------
  it("T03 — repetição da chamada com mesmo externalEventId retorna a mesma exceção", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const body = {
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-idem",
      fxPartnerUserId: "u-1",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    };

    const r1 = await sendEvent(body);
    expect(r1.status).toBe(202);
    const r2 = await sendEvent(body);
    expect(r2.status).toBe(202);

    expect(r1.body.exception.id).toBe(r2.body.exception.id);

    // Only one exception row.
    const rows = await db
      .select()
      .from(operationalExceptions)
      .where(eq(operationalExceptions.productId, product.id));
    expect(rows).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // T04: Listar exceções — retorna somente do produto correto
  // -------------------------------------------------------------------------
  it("T04 — listagem filtra por produto corretamente", async () => {
    const p1 = await openProduct();
    // close p1 dates to produce a late-event exception
    await runClosing(p1.id, "2025-01-02");
    await runClosing(p1.id, "2025-01-03");
    await runClosing(p1.id, "2025-01-06");
    await runClosing(p1.id, "2025-01-07");

    await sendEvent({
      productId: p1.id,
      kind: "investment",
      externalEventId: "evt-p1",
      fxPartnerUserId: "u-1",
      brlAmount: "1000.00",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });

    // Configured product: the exception appears correctly.
    const r1 = await listExceptions(p1.id);
    expect(r1.status).toBe(200);
    expect(r1.body.items).toHaveLength(1);

    // Non-configured product ID: product guard denies the request (single-product guard).
    // Previously this returned 200 with 0 items; now it returns 403 product_access_denied.
    const r2 = await listExceptions("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    expect(r2.status).toBe(403);
    expect(r2.body.error).toBe("product_access_denied");
  });

  // -------------------------------------------------------------------------
  // T05: Listar sem filtro → retorna todas as exceções
  // -------------------------------------------------------------------------
  it("T05 — listagem sem filtro retorna todas as exceções de todos os produtos", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e1", fxPartnerUserId: "u-1",
      brlAmount: "100.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e2", fxPartnerUserId: "u-1",
      brlAmount: "200.00", receivedAtUtc: "2025-01-06T21:00:00Z",
    });

    const r = await request(app)
      .get("/api/operational-exceptions")
      .set(operator.authHeader);
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeGreaterThanOrEqual(2);
  });

  // -------------------------------------------------------------------------
  // T06: Listar com filtro de status
  // -------------------------------------------------------------------------
  it("T06 — listagem filtra por status", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-filter", fxPartnerUserId: "u-1",
      brlAmount: "100.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });

    const pending = await request(app)
      .get(`/api/operational-exceptions?productId=${product.id}&status=pending_review`)
      .set(operator.authHeader);
    expect(pending.body.items).toHaveLength(1);

    const approved = await request(app)
      .get(`/api/operational-exceptions?productId=${product.id}&status=approved_next_cotization`)
      .set(operator.authHeader);
    expect(approved.body.items).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // T07: GET /operational-exceptions/:id retorna 200 com dados completos
  // -------------------------------------------------------------------------
  it("T07 — GET por ID retorna 200 com dados completos", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const r = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-getbyid", fxPartnerUserId: "u-1",
      brlAmount: "500.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(r.status).toBe(202);
    const excId = r.body.exception.id;

    const detail = await getExc(excId);
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(excId);
    expect(detail.body.productId).toBe(product.id);
    expect(detail.body.externalEventId).toBe("e-getbyid");
    expect(detail.body.eventKind).toBe("investment");
    expect(detail.body.status).toBe("pending_review");
    expect(detail.body.originalCotizationBusinessDate).toBeDefined();
    expect(detail.body.suggestedCotizationBusinessDate).toBeDefined();
    expect(detail.body.amountBrl).toBe("500.00");
  });

  // -------------------------------------------------------------------------
  // T08: GET por ID inválido → 404
  // -------------------------------------------------------------------------
  it("T08 — GET por ID inválido retorna 404", async () => {
    const r = await getExc("00000000-0000-0000-0000-000000000000");
    expect(r.status).toBe(404);
  });

  // -------------------------------------------------------------------------
  // T09: Admin aprova com data aberta → 200, cria fx_partner_event + investment_request
  // -------------------------------------------------------------------------
  it("T09 — admin aprova com data aberta cria fx_partner_event e investment_request", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-approve", fxPartnerUserId: "u-1",
      brlAmount: "1500.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(evtRes.status).toBe(202);
    const excId = evtRes.body.exception.id;

    // Approve with 2025-01-08 (next open business day after 2025-01-07).
    const resolve = await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
      reason: "Operador aprovou manualmente.",
    });
    expect(resolve.status).toBe(200);
    expect(resolve.body.status).toBe("approved_next_cotization");
    expect(resolve.body.effectiveCotizationBusinessDate).toBe("2025-01-08");
    expect(resolve.body.resolvedFxPartnerEventId).toBeDefined();

    // fx_partner_event must exist now.
    const evts = await db
      .select()
      .from(fxPartnerEvents)
      .where(
        and(
          eq(fxPartnerEvents.productId, product.id),
          eq(fxPartnerEvents.externalEventId, "e-approve"),
        ),
      );
    expect(evts).toHaveLength(1);
    expect(evts[0].cotizationBusinessDate).toBe("2025-01-08");

    // investment_request must exist with new dates.
    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(1);
    expect(irs[0].cotizationBusinessDate).toBe("2025-01-08");
  });

  // -------------------------------------------------------------------------
  // T10: Aprovação de resgate tardio → cria redemption_request
  // -------------------------------------------------------------------------
  it("T10 — aprovação de resgate tardio cria redemption_request", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "redemption",
      externalEventId: "e-red-late", fxPartnerUserId: "u-1",
      units: "100", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(evtRes.status).toBe(202);
    const excId = evtRes.body.exception.id;

    const resolve = await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
      reason: "Resgate reencaminhado.",
    });
    expect(resolve.status).toBe(200);
    expect(resolve.body.status).toBe("approved_next_cotization");

    // redemption_request must exist with new dates.
    const rrs = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.productId, product.id));
    expect(rrs).toHaveLength(1);
    expect(rrs[0].cotizationBusinessDate).toBe("2025-01-08");
    expect(rrs[0].status).toBe("blocked");
  });

  // -------------------------------------------------------------------------
  // T11: Resolver exceção já aprovada com mesma ação → idempotente (retorna 200)
  // -------------------------------------------------------------------------
  it("T11 — resolver exceção já aprovada retorna current state idempotente", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-idem-resolve", fxPartnerUserId: "u-1",
      brlAmount: "800.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
    });

    // Second call with same action → idempotent, returns same approved state.
    const r2 = await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
    });
    expect(r2.status).toBe(200);
    expect(r2.body.status).toBe("approved_next_cotization");
  });

  // -------------------------------------------------------------------------
  // T12: Aprovar com data efetiva que já está fechada → 400
  // -------------------------------------------------------------------------
  it("T12 — aprovar com data de cotização fechada retorna 400", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-closed-approve", fxPartnerUserId: "u-1",
      brlAmount: "300.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    // Try to approve with 2025-01-06 which is already closed.
    const r = await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-06",
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("date_already_closed");
  });

  // -------------------------------------------------------------------------
  // T13: Aprovar com data que não é dia útil → 400
  // -------------------------------------------------------------------------
  it("T13 — aprovar com data que não é dia útil retorna 400", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-non-bd", fxPartnerUserId: "u-1",
      brlAmount: "300.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    // 2025-01-11 is Saturday.
    const r = await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-11",
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("date_not_business_day");
  });

  // -------------------------------------------------------------------------
  // T14: Aprovar sem effectiveCotizationDate → 400
  // -------------------------------------------------------------------------
  it("T14 — aprovar sem effectiveCotizationDate retorna 400", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-nodate", fxPartnerUserId: "u-1",
      brlAmount: "300.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    const r = await resolveExc(excId, { action: "roll_forward_next_open" });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("missing_effective_date");
  });

  // -------------------------------------------------------------------------
  // T15: Admin rejeita exceção → 200, status rejected
  // -------------------------------------------------------------------------
  it("T15 — admin rejeita exceção → 200 com status rejected", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-reject", fxPartnerUserId: "u-1",
      brlAmount: "400.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    const r = await resolveExc(excId, {
      action: "reject",
      reason: "Evento inválido, não será processado.",
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("rejected");
    expect(r.body.resolutionReason).toBe("Evento inválido, não será processado.");
    expect(r.body.resolvedByEmail).toBe(admin.email);

    // No financial records created.
    const irs = await db
      .select()
      .from(investmentRequests)
      .where(eq(investmentRequests.productId, product.id));
    expect(irs).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // T16: Rejeitar exceção já rejeitada → idempotente (200)
  // -------------------------------------------------------------------------
  it("T16 — rejeitar exceção já rejeitada é idempotente", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-rej-idem", fxPartnerUserId: "u-1",
      brlAmount: "400.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    await resolveExc(excId, { action: "reject" });
    const r2 = await resolveExc(excId, { action: "reject" });
    expect(r2.status).toBe(200);
    expect(r2.body.status).toBe("rejected");
  });

  // -------------------------------------------------------------------------
  // T17: Admin escalona exceção → 200, status escalated_reprocessing
  // -------------------------------------------------------------------------
  it("T17 — admin escalona exceção → 200 com status escalated_reprocessing", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-escalate", fxPartnerUserId: "u-1",
      brlAmount: "600.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    const r = await resolveExc(excId, {
      action: "escalate_reprocessing",
      reason: "Requer análise manual da equipe.",
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("escalated_reprocessing");
    expect(r.body.resolutionReason).toContain("Requer análise");
  });

  // -------------------------------------------------------------------------
  // T18: Escalonar exceção já escalonada → idempotente (200)
  // -------------------------------------------------------------------------
  it("T18 — escalonar exceção já escalonada é idempotente", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-esc-idem", fxPartnerUserId: "u-1",
      brlAmount: "600.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    await resolveExc(excId, { action: "escalate_reprocessing" });
    const r2 = await resolveExc(excId, { action: "escalate_reprocessing" });
    expect(r2.status).toBe(200);
    expect(r2.body.status).toBe("escalated_reprocessing");
  });

  // -------------------------------------------------------------------------
  // T19: Exceção aprovada + tentar rejeitar → 409 already resolved
  // -------------------------------------------------------------------------
  it("T19 — tentar ação diferente em exceção já resolvida → 409", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-conflict", fxPartnerUserId: "u-1",
      brlAmount: "700.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    await resolveExc(excId, {
      action: "roll_forward_next_open",
      effectiveCotizationDate: "2025-01-08",
    });

    const r = await resolveExc(excId, { action: "reject" });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("exception_already_resolved");
  });

  // -------------------------------------------------------------------------
  // T20: Operator NÃO pode resolver → 403
  // -------------------------------------------------------------------------
  it("T20 — operator não pode resolver exceção → 403", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-op-resolve", fxPartnerUserId: "u-1",
      brlAmount: "500.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    const r = await resolveExc(excId, {
      action: "reject",
    }, operator);
    expect(r.status).toBe(403);
  });

  // -------------------------------------------------------------------------
  // T21: Viewer NÃO pode resolver → 403
  // -------------------------------------------------------------------------
  it("T21 — viewer não pode resolver exceção → 403", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-viewer", fxPartnerUserId: "u-1",
      brlAmount: "500.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    const r = await resolveExc(excId, {
      action: "reject",
    }, viewer);
    expect(r.status).toBe(403);
  });

  // -------------------------------------------------------------------------
  // T22: Viewer e operator PODEM listar e ver detalhes → 200
  // -------------------------------------------------------------------------
  it("T22 — viewer e operator podem listar e ver detalhes", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const evtRes = await sendEvent({
      productId: product.id, kind: "investment",
      externalEventId: "e-read-access", fxPartnerUserId: "u-1",
      brlAmount: "500.00", receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    const excId = evtRes.body.exception.id;

    const listV = await listExceptions(product.id, viewer);
    expect(listV.status).toBe(200);
    expect(listV.body.items).toHaveLength(1);

    const detailV = await getExc(excId, viewer);
    expect(detailV.status).toBe(200);

    const listO = await listExceptions(product.id, operator);
    expect(listO.status).toBe(200);

    const detailO = await getExc(excId, operator);
    expect(detailO.status).toBe(200);
  });

  // -------------------------------------------------------------------------
  // T23: Evento normal em produto sem fechamentos ainda funciona normalmente
  // -------------------------------------------------------------------------
  it("T23 — evento em produto sem fechamentos segue o fluxo normal (201)", async () => {
    const product = await openProduct();
    // No closings at all.
    const res = await sendEvent({
      productId: product.id,
      kind: "investment",
      externalEventId: "evt-fresh",
      fxPartnerUserId: "u-1",
      brlAmount: "2000.00",
      receivedAtUtc: "2025-02-03T10:00:00Z",
    });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // T24: Resgate tardio → 202 + exceção (não só aporte)
  // -------------------------------------------------------------------------
  it("T24 — resgate tardio retorna 202 e cria exceção corretamente", async () => {
    const product = await openProduct();
    await runClosing(product.id, "2025-01-02");
    await runClosing(product.id, "2025-01-03");
    await runClosing(product.id, "2025-01-06");
    await runClosing(product.id, "2025-01-07");

    const res = await sendEvent({
      productId: product.id,
      kind: "redemption",
      externalEventId: "e-red-late-2",
      fxPartnerUserId: "u-1",
      units: "50",
      receivedAtUtc: "2025-01-06T20:00:00Z",
    });
    expect(res.status).toBe(202);
    expect(res.body.routed_to).toBe("operational_exception");
    expect(res.body.exception.eventKind).toBe("redemption");
    expect(res.body.exception.status).toBe("pending_review");

    // Must NOT block units yet.
    const rrs = await db
      .select()
      .from(redemptionRequests)
      .where(eq(redemptionRequests.productId, product.id));
    expect(rrs).toHaveLength(0);
  });
});
