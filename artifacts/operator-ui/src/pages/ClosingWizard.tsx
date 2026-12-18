import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { ApiError, api, friendlyError, type ClosingInputs, type ClosingInvestment, type ClosingRedemption, type ClosingResult, type PendingAllocation, type LatestClosingResponse, type InvestmentRequest } from "@/lib/api";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import {
  translateCashAccountKind,
  translateCashAccountName,
  translateLineLabel,
  translateLineType,
  translateAllocationType,
  translateAllocationReason,
} from "@/lib/i18n";

export default function ClosingWizard() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function isClosingResult(x: unknown): x is ClosingResult {
  return !!x && typeof x === "object" && "status" in (x as Record<string, unknown>)
    && "preBatchEconomicNav" in (x as Record<string, unknown>);
}

type Step = 1 | 2 | 3 | 4;

function Inner({ productId }: { productId: string }) {
  const [step, setStep] = useState<Step>(1);
  const [businessDate, setBusinessDate] = useState<string>("");
  const [inputs, setInputs] = useState<ClosingInputs | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState<ClosingResult | null>(null);
  const [committed, setCommitted] = useState<ClosingResult | null>(null);
  const [myEmail, setMyEmail] = useState<string | null>(null);
  const [latestClosing, setLatestClosing] = useState<LatestClosingResponse | null>(null);
  const [closedDates, setClosedDates] = useState<Set<string>>(new Set());
  const [investmentRequests, setInvestmentRequests] = useState<InvestmentRequest[]>([]);
  const [, nav] = useLocation();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [latest, list, me] = await Promise.all([
        api.get<LatestClosingResponse>(`/products/${productId}/latest-closing`),
        api.get<{ items: Array<{ businessDate: string; status: string }> }>(`/closings?productId=${productId}`),
        api.get<{ email: string }>("/me"),
      ]);
      if (cancelled) return;
      setLatestClosing(latest);
      setClosedDates(new Set(list.items.filter((i) => i.status === "closed").map((i) => i.businessDate)));
      setMyEmail(me.email);
    }
    load();
    return () => { cancelled = true; };
  }, [productId]);

  const isDateAlreadyClosed = businessDate ? closedDates.has(businessDate) : false;

  async function loadInputs() {
    if (!businessDate) {
      setErr("Selecione a data de fechamento.");
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const [r, investments] = await Promise.all([
        api.get<ClosingInputs>(
          `/closing-inputs?productId=${productId}&businessDate=${businessDate}`,
        ),
        api.get<{ items: InvestmentRequest[] }>(
          `/investment-requests?productId=${productId}`,
        ),
      ]);
      setInputs(r);
      setInvestmentRequests(investments.items);
      setStep(2);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }

  async function refreshPendingInputs() {
    if (!businessDate) return;
    const [r, investments] = await Promise.all([
      api.get<ClosingInputs>(
        `/closing-inputs?productId=${productId}&businessDate=${businessDate}`,
      ),
      api.get<{ items: InvestmentRequest[] }>(
        `/investment-requests?productId=${productId}`,
      ),
    ]);
    setInputs(r);
    setInvestmentRequests(investments.items);
  }

  async function runDryRun() {
    setLoading(true);
    setErr(null);
    try {
      const r = await api.post<ClosingResult>(`/closings/run`, {
        productId, businessDate, dryRun: true,
      });
      setDryRun(r);
      setStep(3);
    } catch (e) {
      // The engine returns a structured ClosingResult on the error path when
      // validations fail — surface it so the operator can see the diagnostics.
      if (e instanceof ApiError && isClosingResult(e.data)) {
        setDryRun(e.data);
        setStep(3);
      } else {
        setErr(friendlyError(e));
      }
    } finally {
      setLoading(false);
    }
  }

  async function commit() {
    setLoading(true);
    setErr(null);
    try {
      const r = await api.post<ClosingResult>(`/closings/run`, {
        productId, businessDate, dryRun: false,
      });
      setCommitted(r);
      setStep(4);
    } catch (e) {
      if (e instanceof ApiError && isClosingResult(e.data)) {
        setDryRun(e.data);
        setStep(3);
        setErr("Confirmação bloqueada pelas validações do engine. Veja os detalhes abaixo.");
      } else {
        setErr(friendlyError(e));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 className="h1">Fechamento de cota</h1>
      <div className="banner banner-info">
        Esta tela executa o <strong>fechamento da cota</strong> de um dia útil. O engine
        carrega os preços do dia, processa os aportes e resgates em cotização,
        provisiona a taxa de administração e grava o snapshot oficial de NAV. A
        operação é executada em duas etapas: <strong>simulação</strong> (não persiste) e,
        se tudo estiver válido, <strong>confirmação</strong>.
      </div>
      <Stepper step={step} />
      {err && <div className="banner">{err}</div>}

      {step === 1 && (
        <div className="panel panel-pad" style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 520 }}>
          <h2 className="h2">Passo 1 · Selecione a data de fechamento</h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 4, fontSize: 12 }}>
            A data <strong>D</strong> escolhida abaixo é o dia útil cujo fechamento será executado.
            O engine cotizará todos os eventos FX Partner cuja
            <em> data de cotização (cotization_business_date)</em> seja exatamente <strong>D</strong>,
            calculará a cota oficial do dia, marcará os ativos a mercado pelo preço de
            fechamento de <strong>D</strong> e provisionará a taxa do dia.
          </p>

          {latestClosing && latestClosing.closed && latestClosing.businessDate && (
            <div className="banner banner-info" style={{ fontSize: 12 }}>
              <strong>Último fechamento:</strong> {fmtDate(latestClosing.businessDate)}
              {latestClosing.officialCota && (
                <span> — cota oficial: {fmtNumber(latestClosing.officialCota)}</span>
              )}
              {latestClosing.closedBy && (
                <span> — por {latestClosing.closedBy}</span>
              )}
            </div>
          )}
          {latestClosing && !latestClosing.closed && (
            <div className="banner banner-info" style={{ fontSize: 12 }}>
              Nenhum fechamento registrado ainda. O primeiro fechamento define a cota inicial.
            </div>
          )}

          <label className="muted" style={{ fontSize: 11 }}>Data de fechamento (dd/mm/aaaa)</label>
          <input
            className="input"
            type="date"
            value={businessDate}
            onChange={(e) => setBusinessDate(e.target.value)}
          />
          {isDateAlreadyClosed && (
            <div className="banner" style={{ fontSize: 12 }}>
              <strong>Atenção:</strong> esta data já foi fechada. Selecione a próxima data útil para continuar.
            </div>
          )}
          <div className="muted" style={{ fontSize: 10, marginTop: -4 }}>
            Use o seletor de data ou digite no formato dd/mm/aaaa. O backend recebe a
            data em formato ISO (aaaa-mm-dd) automaticamente.
          </div>
          <div className="muted" style={{ fontSize: 11 }}>
            Responsável: <strong style={{ color: "var(--text)" }}>{myEmail ?? "—"}</strong>
          </div>
          <button className="btn btn-primary" onClick={loadInputs} disabled={loading || !businessDate || isDateAlreadyClosed}>
            {loading ? "Carregando…" : "Carregar entradas e prosseguir"}
          </button>
        </div>
      )}

      {step === 2 && inputs && (
        <InputsReview
          inputs={inputs}
          investmentRequests={investmentRequests}
          onPendingInvestmentChanged={refreshPendingInputs}
          onBack={() => setStep(1)}
          onContinue={runDryRun}
          loading={loading}
        />
      )}

      {step === 3 && dryRun && (
        <DryRunReview result={dryRun} onBack={() => setStep(2)} onCommit={commit} loading={loading} />
      )}

      {step === 4 && committed && (
        <Committed result={committed} onDone={() => nav(`/closings/${committed.businessDate}`)} />
      )}
    </div>
  );
}

function GatesChecklist({ inputs }: { inputs: ClosingInputs }) {
  const missingPrice = inputs.assetPositions.some((a) => a.closePrice == null);
  const noOpeningCash = inputs.cashAccounts.length === 0;
  const items: Array<{ ok: boolean; label: string }> = [
    { ok: !noOpeningCash, label: "Contas de caixa configuradas" },
    { ok: !missingPrice, label: "Preços de fechamento dos ativos do dia" },
    { ok: true, label: `Dia útil ${fmtDate(inputs.businessDate)} no calendário` },
    {
      ok: true,
      label: `Eventos em cotização identificados (${inputs.openInvestments.length} aporte(s), ${inputs.openRedemptions.length} resgate(s))`,
    },
  ];
  return (
    <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em" }}>
        Pré-requisitos do fechamento
      </span>
      {items.map((it) => (
        <div key={it.label} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <span className={`tag ${it.ok ? "tag-included" : "tag-warn"}`} style={{ minWidth: 16, textAlign: "center" }}>
            {it.ok ? "✓" : "!"}
          </span>
          <span>{it.label}</span>
        </div>
      ))}
      {(missingPrice || noOpeningCash) && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
          Itens com aviso podem causar bloqueio na simulação. Corrija-os antes de prosseguir.
        </div>
      )}
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const labels = [
    "1. Data de fechamento",
    "2. Revisar entradas",
    "3. Simulação (dry-run)",
    "4. Confirmado",
  ];
  return (
    <div style={{ display: "flex", gap: 8 }}>
      {labels.map((l, i) => {
        const n = (i + 1) as Step;
        const active = n === step;
        const done = n < step;
        return (
          <div
            key={l}
            className="panel"
            style={{
              flex: 1,
              padding: "8px 12px",
              background: active ? "var(--brand)" : done ? "#e6f1ea" : "#fff",
              color: active ? "var(--brand-fg)" : done ? "var(--good)" : "var(--muted)",
              borderColor: active ? "var(--brand)" : "var(--border)",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            {l}
          </div>
        );
      })}
    </div>
  );
}

function InputsReview({
  inputs, investmentRequests, onPendingInvestmentChanged, onBack, onContinue, loading,
}: {
  inputs: ClosingInputs;
  investmentRequests: InvestmentRequest[];
  onPendingInvestmentChanged: () => Promise<void>;
  onBack: () => void;
  onContinue: () => void;
  loading: boolean;
}) {
  const requestsById = new Map(investmentRequests.map((request) => [request.id, request]));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="panel panel-pad">
        <h2 className="h2">Passo 2 · Entradas para {fmtDate(inputs.businessDate)}</h2>
        <p className="muted" style={{ marginTop: 6, marginBottom: 6 }}>
          Estas são as entradas brutas que o engine vai ler. Nenhum cálculo é feito na interface.
        </p>
        <GatesChecklist inputs={inputs} />
      </div>

      <Section title={`Contas de caixa (${inputs.cashAccounts.length})`}>
        <table className="data">
          <thead><tr><th>Nome</th><th>Tipo</th><th className="num">Saldo</th></tr></thead>
          <tbody>
            {inputs.cashAccounts.map((c) => (
              <tr key={c.id}>
                <td>{translateCashAccountName(c.name)}</td>
                <td><span className="tag tag-muted">{translateCashAccountKind(c.kind)}</span></td>
                <td className="num">{fmtMoney(c.currentBalance)}</td>
              </tr>
            ))}
            {inputs.cashAccounts.length === 0 && (
              <tr><td colSpan={3} className="muted">Nenhuma conta de caixa.</td></tr>
            )}
          </tbody>
        </table>
      </Section>

      <Section title={`Posições de ativos com preços (${inputs.assetPositions.length})`}>
        <table className="data">
          <thead><tr>
            <th>Ticker</th>
            <th className="num">Quantidade</th>
            <th className="num">Custo médio</th>
            <th className="num">Preço de fechamento ({fmtDate(inputs.businessDate)})</th>
          </tr></thead>
          <tbody>
            {inputs.assetPositions.map((a) => (
              <tr key={a.ticker}>
                <td className="mono">{a.ticker}</td>
                <td className="num">{fmtNumber(a.quantity)}</td>
                <td className="num">{fmtNumber(a.avgCost)}</td>
                <td className="num">
                  {a.closePrice == null
                    ? <span className="tag tag-warn">faltando</span>
                    : fmtNumber(a.closePrice)}
                </td>
              </tr>
            ))}
            {inputs.assetPositions.length === 0 && (
              <tr><td colSpan={4} className="muted">Nenhuma posição de ativo.</td></tr>
            )}
          </tbody>
        </table>
      </Section>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Section title={`Alocações pendentes de investimento (${inputs.pendingAllocations.length})`}>
          <PendingAllocationsList
            rows={inputs.pendingAllocations}
            requestsById={requestsById}
            productId={inputs.productId}
            onChanged={onPendingInvestmentChanged}
          />
        </Section>
        <Section title={`Resgates a pagar em aberto (${inputs.openRedemptionPayables.length})`}>
          <RawList rows={inputs.openRedemptionPayables} />
        </Section>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Section title={`Aportes cotizando hoje (${inputs.openInvestments.length})`}>
          <InvestmentsList rows={inputs.openInvestments} />
        </Section>
        <Section title={`Resgates cotizando hoje (${inputs.openRedemptions.length})`}>
          <RedemptionsList rows={inputs.openRedemptions} />
        </Section>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn" onClick={onBack}>Voltar</button>
        <button className="btn btn-primary" onClick={onContinue} disabled={loading}>
          {loading ? "Executando…" : "Executar simulação"}
        </button>
      </div>
    </div>
  );
}

function DryRunReview({
  result, onBack, onCommit, loading,
}: {
  result: ClosingResult; onBack: () => void; onCommit: () => void; loading: boolean;
}) {
  const blocked = result.status === "blocked" || (result.blockingValidations?.length ?? 0) > 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="panel panel-pad">
        <h2 className="h2">Passo 3 · Resultado da simulação</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          Todos os valores vêm diretamente da resposta do engine. Nada é calculado no navegador.
        </p>
      </div>

      {blocked && (
        <div className="banner">
          <strong>Bloqueado.</strong> Resolva os problemas abaixo e execute novamente.
          <ul style={{ marginTop: 6, paddingLeft: 18 }}>
            {result.blockingValidations.map((b, i) => (
              <li key={i}><span className="mono">{b.code}</span>: {b.message}</li>
            ))}
          </ul>
        </div>
      )}

      <ElevenFields result={result} />

      {result.warnings.length > 0 && (
        <Section title="Avisos">
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </Section>
      )}

      <Reconciliation lines={result.reconciliation} />

      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn" onClick={onBack}>Voltar</button>
        <button className="btn btn-primary" onClick={onCommit} disabled={loading || blocked}>
          {loading ? "Confirmando…" : "Confirmar fechamento"}
        </button>
      </div>
    </div>
  );
}

function translateStatus(s: ClosingResult["status"]): string {
  switch (s) {
    case "closed": return "fechado";
    case "dry_run": return "simulação";
    case "blocked": return "bloqueado";
    case "already_closed": return "já fechado";
    default: return s;
  }
}

function Committed({ result, onDone }: { result: ClosingResult; onDone: () => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="banner banner-info">
        <strong>Status: {translateStatus(result.status)}.</strong> Snapshot {result.persisted ? "persistido" : "não persistido"}.
      </div>
      <ElevenFields result={result} />
      <Reconciliation lines={result.reconciliation} />
      <button className="btn btn-primary" onClick={onDone}>Abrir detalhe do fechamento</button>
    </div>
  );
}

function ElevenFields({ result }: { result: ClosingResult }) {
  const F = [
    { k: "1. NAV econômico pré-batch", v: fmtMoney(result.preBatchEconomicNav) },
    { k: "2. Cotas em circulação (antes do batch)", v: fmtNumber(result.unitsOutstandingBeforeBatch) },
    { k: "3. Cota oficial", v: fmtNumber(result.officialCota) },
    { k: "4. NAV econômico pós-batch", v: fmtMoney(result.postBatchEconomicNav) },
    { k: "5. Cotas em circulação (após o batch)", v: fmtNumber(result.unitsOutstandingAfterBatch) },
    { k: "6. Provisão de taxa do dia", v: fmtMoney(result.feeProvisionToday) },
    { k: "7. Valor investido (batch)", v: fmtMoney(result.batchInvestmentAmount) },
    { k: "8. Cotas emitidas (batch)", v: fmtNumber(result.batchUnitsIssued) },
    { k: "9. Valor resgatado (batch)", v: fmtMoney(result.batchRedemptionAmount) },
    { k: "10. Cotas queimadas (batch)", v: fmtNumber(result.batchUnitsBurned) },
    {
      k: "11. Resgates a pagar criados / exclusão pendente liberada",
      v: `${fmtMoney(result.redemptionsPayableCreated)} / ${fmtMoney(result.pendingInvestmentExclusionReleased)}`,
    },
  ];
  return (
    <div className="panel panel-pad">
      <h2 className="h2">Campos do fechamento ({F.length})</h2>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, 1fr)",
          gap: "6px 24px",
          marginTop: 10,
        }}
      >
        {F.map((f) => (
          <div key={f.k} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
            <span className="muted" style={{ fontSize: 12 }}>{f.k}</span>
            <span className="mono" style={{ fontWeight: 600 }}>{f.v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Reconciliation({ lines }: { lines: ClosingResult["reconciliation"] }) {
  return (
    <Section title={`Reconciliação do NAV (${lines.length} linhas)`}>
      <table className="data">
        <thead><tr><th>Rótulo</th><th>Tipo</th><th>Incluída</th><th className="num">Valor</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>{translateLineLabel(l.label)}</td>
              <td><span className="tag tag-muted">{translateLineType(l.lineType)}</span></td>
              <td>
                {l.includedInNav
                  ? <span className="tag tag-included">incluída</span>
                  : <span className="tag tag-excluded">excluída</span>}
              </td>
              <td className="num">{fmtMoney(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function InvestmentsList({ rows }: { rows: ClosingInvestment[] }) {
  if (rows.length === 0) return <div className="panel-pad muted">Nenhum aporte cotizando hoje.</div>;
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Investidor</th>
          <th className="num">Valor (R$)</th>
          <th>D solicitação</th>
          <th>D cotização</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>{r.investorName ?? <span className="muted">{r.fxPartnerUserId.slice(0, 8)}…</span>}</td>
            <td className="num">{fmtMoney(r.brlAmount)}</td>
            <td>{fmtDate(r.requestBusinessDate)}</td>
            <td>{fmtDate(r.cotizationBusinessDate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RedemptionsList({ rows }: { rows: ClosingRedemption[] }) {
  if (rows.length === 0) return <div className="panel-pad muted">Nenhum resgate cotizando hoje.</div>;
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Investidor</th>
          <th className="num">Cotas</th>
          <th>D solicitação</th>
          <th>D cotização</th>
          <th>D pagamento</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>{r.investorName ?? <span className="muted">{r.fxPartnerUserId.slice(0, 8)}…</span>}</td>
            <td className="num">{fmtNumber(r.unitsRequested)}</td>
            <td>{fmtDate(r.requestBusinessDate)}</td>
            <td>{fmtDate(r.cotizationBusinessDate)}</td>
            <td>{fmtDate(r.paymentBusinessDate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel">
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
        <h2 className="h2">{title}</h2>
      </div>
      <div>{children}</div>
    </div>
  );
}

function PendingAllocationsList({
  rows,
  requestsById,
  productId,
  onChanged,
}: {
  rows: PendingAllocation[];
  requestsById: Map<string, InvestmentRequest>;
  productId: string;
  onChanged: () => Promise<void>;
}) {
  if (rows.length === 0) {
    return <div className="panel-pad muted">Nenhuma alocação pendente.</div>;
  }
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Investidor</th>
          <th>Tipo</th>
          <th>Valor excluído</th>
          <th>Ativo</th>
          <th>Qt.</th>
          <th>Origem</th>
          <th>Data</th>
          <th>Ação</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id}>
            <td className="mono">{a.fxPartnerUserId}</td>
            <td>{translateAllocationType(a.allocationType)}</td>
            <td style={{ textAlign: "right" }}>{fmtMoney(a.amountBrlAtAllocation)}</td>
            <td>{a.assetTicker ?? "—"}</td>
            <td>{a.assetQuantity ? fmtNumber(a.assetQuantity) : "—"}</td>
            <td>{translateAllocationReason(a.reason ?? "")}</td>
            <td>{fmtDate(a.createdAtBusinessDate)}</td>
            <td>
              {(() => {
                const request = requestsById.get(a.investmentRequestId);
                const canReject =
                  request &&
                  (request.status === "pending_cotization" || request.status === "rejected") &&
                  request.cotizedAt == null &&
                  request.cotaUsed == null &&
                  request.unitsIssued == null;
                return canReject ? (
                  <RejectInvestmentButton
                    investmentRequestId={a.investmentRequestId}
                    productId={productId}
                    onDone={onChanged}
                  />
                ) : null;
              })()}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RejectInvestmentButton({
  investmentRequestId,
  productId,
  onDone,
}: {
  investmentRequestId: string;
  productId: string;
  onDone: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  const click = async () => {
    const reason = window.prompt("Motivo da rejeição do aporte?");
    if (!reason?.trim()) return;
    if (!window.confirm("Isto rejeita o aporte e estorna o caixa recebido. Não afeta cota, NAV nem unidades.")) {
      return;
    }

    setBusy(true);
    try {
      await api.post(
        `/investment-requests/${investmentRequestId}/cancel`,
        { productId, reason: reason.trim() },
      );
      await onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button className="btn" onClick={click} disabled={busy}>
      {busy ? "…" : "Rejeitar aporte"}
    </button>
  );
}

function RawList({ rows }: { rows: Array<Record<string, unknown>> }) {
  if (rows.length === 0) {
    return <div className="panel-pad muted">Nenhum.</div>;
  }
  const keys = Object.keys(rows[0]).slice(0, 6);
  return (
    <table className="data">
      <thead><tr>{keys.map((k) => <th key={k}>{k}</th>)}</tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {keys.map((k) => (
              <td key={k} className="mono" style={{ fontSize: 12 }}>
                {r[k] == null ? "—" : String(r[k]).slice(0, 40)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
