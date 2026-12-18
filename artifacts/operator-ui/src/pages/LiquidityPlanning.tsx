import { useEffect, useRef, useState, type ReactNode } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, csvUrl } from "@/lib/api";
import { fmtDate, fmtMoney } from "@/lib/format";

type LiquidityPlan = {
  id: string;
  productId: string;
  redemptionRequestId: string;
  fxPartnerUserId: string;
  unitsBlocked: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  expectedPaymentBusinessDate: string;
  latestOfficialCota: string | null;
  estimatedBrlAmount: string | null;
  finalBrlAmount: string | null;
  freeOperationalCashSnapshot: string;
  pendingInvestmentCashAvailable: string;
  pendingInvestmentCashAllocatedAsBridge: string;
  estimatedNetCashNeed: string;
  latestLfts11Price: string | null;
  suggestedLfts11Qty: number;
  estimatedSettlementDate: string | null;
  linkedTradeId: string | null;
  status: string;
};

type PlanDetail = {
  plan: LiquidityPlan;
  bridgeAllocations: Array<{
    id: string;
    investmentRequestId: string;
    amountBrl: string;
    status: string;
    reason: string | null;
    createdAt: string;
    createdBy: string | null;
  }>;
  payable?: { id: string; status: string; brlAmount: string } | null;
  payout?: { id: string; status: string } | null;
};

const PONTE_TOOLTIP =
  "Ponte de liquidez é o uso temporário de caixa de aportes pendentes para pagar resgates, antes da emissão das cotas desses aportes. Esse valor não entra no NAV econômico até a cotização.";

function HelpIcon({ tip }: { tip: string }) {
  return (
    <span
      title={tip}
      aria-label={tip}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 14,
        height: 14,
        borderRadius: "50%",
        border: "1px solid var(--border)",
        color: "var(--muted, #888)",
        fontSize: 9,
        fontWeight: 700,
        marginLeft: 4,
        cursor: "help",
        userSelect: "none",
      }}
    >
      ?
    </span>
  );
}

type PendingInvestment = {
  id: string;
  fxPartnerUserId: string;
  userName: string | null;
  brlAmount: string;
  status: string;
  requestBusinessDate: string;
};

function newSubmissionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const STATUS_LABEL: Record<string, string> = {
  no_sale_needed: "Sem venda necessária",
  sale_suggested: "Venda sugerida",
  sale_registered: "Venda registrada",
  cash_settled: "Caixa liquidado",
  shortfall: "Déficit de caixa",
  final_amount_confirmed: "Valor final confirmado",
};

const STATUS_TAG_CLASS: Record<string, string> = {
  no_sale_needed: "tag-included",
  sale_suggested: "tag-warn",
  sale_registered: "tag-info",
  cash_settled: "tag-included",
  shortfall: "tag-excluded",
  final_amount_confirmed: "tag-brand",
};

// UI-only helpers (no financial math — purely presentation):
// - sumDecimal: simple aggregation of backend-provided decimal strings for KPI cards.
// - clampPositive: do not render negative "necessidade"; surplus is shown separately.
function sumDecimal(values: Array<string | null | undefined>): number {
  let acc = 0;
  for (const v of values) {
    if (!v) continue;
    const n = Number(v);
    if (Number.isFinite(n)) acc += n;
  }
  return acc;
}
function clampPositive(v: string | number | null | undefined): number {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  if (!Number.isFinite(n)) return 0;
  return n > 0 ? n : 0;
}
function negToSurplus(v: string | number | null | undefined): number {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? -n : 0;
}
function shortId(id: string, head = 8): string {
  return id.length > head + 2 ? `${id.slice(0, head)}…` : id;
}

export default function LiquidityPlanningPage() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [plans, setPlans] = useState<LiquidityPlan[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    api
      .get<{ items: LiquidityPlan[] }>(`/liquidity-plans?productId=${productId}`)
      .then((r) => setPlans(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, reload]);

  const refreshAll = async () => {
    setRefreshing(true);
    setErr(null);
    setRefreshMsg(null);
    try {
      const r = await api.post<{ refreshed: number }>(
        `/liquidity-plans/refresh?productId=${productId}`,
        {},
      );
      setRefreshMsg(`Planejamento atualizado (${r.refreshed} resgate(s)).`);
      setReload((n) => n + 1);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 className="h1" style={{ margin: 0 }}>Planejamento de Liquidez</h1>
      <div className="banner banner-info">
        Estimativas baseadas na <strong>última cota oficial</strong> e no{" "}
        <strong>último preço conhecido do LFTS11</strong>. Este planejamento{" "}
        <strong>não altera cota, NAV nem unidades</strong>. Ele apenas ajuda o
        operador a decidir se há caixa suficiente, se pode usar aportes
        pendentes como <em>ponte de liquidez</em>
        <HelpIcon tip={PONTE_TOOLTIP} /> ou se será necessária venda de LFTS11.
      </div>
      {err && <div className="banner">{err}</div>}
      {refreshMsg && <div className="banner banner-info">{refreshMsg}</div>}

      {plans.length > 0 && <SummaryCards plans={plans} />}

      <div className="panel">
        <div
          className="panel-pad"
          style={{
            borderBottom: "1px solid var(--border)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <h2 className="h2">Resgates pendentes</h2>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn"
              onClick={refreshAll}
              disabled={refreshing}
              title="Recalcula o planejamento de todos os resgates pendentes"
            >
              {refreshing ? "Atualizando…" : "Atualizar planejamento"}
            </button>
            <a
              className="btn"
              href={csvUrl(`/liquidity-plans?productId=${productId}`)}
              target="_blank"
              rel="noreferrer"
            >
              Exportar CSV
            </a>
          </div>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Usuário</th>
              <th>Pedido</th>
              <th>Cotização</th>
              <th>Pgto. esperado</th>
              <th className="num">Unidades</th>
              <th className="num">Cota</th>
              <th className="num">BRL estimado</th>
              <th className="num">Caixa livre</th>
              <th className="num" title="Aportes pendentes disponíveis para uso como ponte">
                Aportes pend.<HelpIcon tip={PONTE_TOOLTIP} />
              </th>
              <th className="num" title="Caixa de aportes pendentes alocado/usado como ponte para este resgate">
                Caixa pend. usado<HelpIcon tip={PONTE_TOOLTIP} />
              </th>
              <th className="num">Venda necessária</th>
              <th className="num">Qtd. LFTS11 sugerida</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              const need = clampPositive(p.estimatedNetCashNeed);
              const surplus = negToSurplus(p.estimatedNetCashNeed);
              const tagClass = STATUS_TAG_CLASS[p.status] ?? "tag-muted";
              return (
                <tr key={p.id}>
                  <td>
                    <span
                      title={p.fxPartnerUserId}
                      style={{
                        fontFamily: "monospace",
                        fontSize: 11,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {shortId(p.fxPartnerUserId)}
                    </span>
                  </td>
                  <td>{fmtDate(p.requestBusinessDate)}</td>
                  <td>{fmtDate(p.cotizationBusinessDate)}</td>
                  <td>{fmtDate(p.expectedPaymentBusinessDate)}</td>
                  <td className="num">{p.unitsBlocked}</td>
                  <td className="num">{p.latestOfficialCota ?? "—"}</td>
                  <td className="num">
                    {p.finalBrlAmount
                      ? fmtMoney(p.finalBrlAmount)
                      : fmtMoney(p.estimatedBrlAmount ?? "0")}
                    {p.finalBrlAmount && (
                      <span className="tag tag-muted" style={{ marginLeft: 4 }}>
                        final
                      </span>
                    )}
                  </td>
                  <td className="num">{fmtMoney(p.freeOperationalCashSnapshot)}</td>
                  <td className="num">
                    {fmtMoney(p.pendingInvestmentCashAvailable)}
                  </td>
                  <td className="num">
                    {fmtMoney(p.pendingInvestmentCashAllocatedAsBridge)}
                  </td>
                  <td className="num">
                    {fmtMoney(need.toFixed(2))}
                    {surplus > 0 && (
                      <div
                        className="muted"
                        style={{ fontSize: 10, marginTop: 2, whiteSpace: "nowrap" }}
                        title="Sobra calculada para esta linha apenas (não acumulado entre resgates). Cada plano é avaliado isoladamente contra o snapshot de caixa livre."
                      >
                        +{fmtMoney(surplus.toFixed(2))} sobra (linha)
                      </div>
                    )}
                  </td>
                  <td className="num">{p.suggestedLfts11Qty}</td>
                  <td>
                    <span
                      className={`tag ${tagClass}`}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {STATUS_LABEL[p.status] ?? p.status}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn"
                      onClick={() => setOpenId(openId === p.id ? null : p.id)}
                    >
                      {openId === p.id ? "Fechar" : "Detalhes"}
                    </button>
                  </td>
                </tr>
              );
            })}
            {plans.length === 0 && (
              <tr>
                <td colSpan={14} className="muted" style={{ padding: 20, textAlign: "center" }}>
                  Nenhum resgate pendente. Se houver resgates com status
                  {" "}<em>cotas bloqueadas</em>, clique em{" "}
                  <strong>Atualizar planejamento</strong> para gerar o plano.
                  Caso contrário, registre um evento de resgate para visualizar
                  o planejamento de liquidez.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {openId && (
        <DetailPanel
          productId={productId}
          planId={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => setReload((n) => n + 1)}
        />
      )}
    </div>
  );
}

function SummaryCards({ plans }: { plans: LiquidityPlan[] }) {
  // Per-plan aggregations (each row is independent):
  const totalEstimatedBrl = sumDecimal(
    plans.map((p) => p.finalBrlAmount ?? p.estimatedBrlAmount),
  );
  const totalBridgeAllocated = sumDecimal(
    plans.map((p) => p.pendingInvestmentCashAllocatedAsBridge),
  );
  const totalNetNeed = plans.reduce(
    (acc, p) => acc + clampPositive(p.estimatedNetCashNeed),
    0,
  );
  const totalLfts11 = plans.reduce(
    (acc, p) => acc + (p.suggestedLfts11Qty || 0),
    0,
  );
  // Global snapshots (same value across plans — take from any row):
  const first = plans[0];
  const freeCash = first ? first.freeOperationalCashSnapshot : "0";
  const pendingAvail = first ? first.pendingInvestmentCashAvailable : "0";

  const cards: Array<{ label: string; value: string; hint?: string; tip?: string }> = [
    { label: "Resgates estimados", value: fmtMoney(totalEstimatedBrl.toFixed(2)) },
    {
      label: "Caixa operacional livre",
      value: fmtMoney(freeCash),
      hint: "snapshot",
    },
    {
      label: "Aportes pendentes disponíveis",
      value: fmtMoney(pendingAvail),
      hint: "snapshot",
      tip: PONTE_TOOLTIP,
    },
    {
      label: "Caixa pendente usado como ponte",
      value: fmtMoney(totalBridgeAllocated.toFixed(2)),
      tip: PONTE_TOOLTIP,
    },
    {
      label: "Venda necessária de LFTS11",
      value: fmtMoney(totalNetNeed.toFixed(2)),
    },
    { label: "Qtd. LFTS11 sugerida para venda", value: String(totalLfts11) },
  ];

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
        gap: 8,
      }}
    >
      {cards.map((c) => (
        <div key={c.label} className="panel panel-pad" style={{ padding: 12 }}>
          <div
            className="muted"
            style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.4 }}
          >
            {c.label}
            {c.tip && <HelpIcon tip={c.tip} />}
            {c.hint && (
              <span
                className="tag tag-muted"
                style={{ marginLeft: 6, fontSize: 9, padding: "0 4px" }}
              >
                {c.hint}
              </span>
            )}
          </div>
          <div style={{ fontSize: 18, fontWeight: 600, marginTop: 4 }}>{c.value}</div>
        </div>
      ))}
    </div>
  );
}

function DetailPanel({
  productId,
  planId,
  onClose,
  onChanged,
}: {
  productId: string;
  planId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [pending, setPending] = useState<PendingInvestment[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setErr(null);
    // The plan detail is the source of truth for the modal. The pending
    // investments list feeds the "Alocar ponte" form only — if it fails, we
    // still want to show the modal, just without the bridge picker. We use
    // allSettled so a transient failure on the pending-investments call
    // never blocks the operator-facing detail view.
    Promise.allSettled([
      api.get<PlanDetail>(`/liquidity-plans/${planId}`),
      api.get<{ items: PendingInvestment[] }>(
        `/investment-requests?productId=${productId}`,
      ),
    ]).then(([dRes, invRes]) => {
      if (dRes.status === "fulfilled") {
        setDetail(dRes.value);
      } else {
        setErr(friendlyError(dRes.reason));
      }
      if (invRes.status === "fulfilled") {
        // Filter to pending-cotization on the client (the endpoint returns all).
        setPending(invRes.value.items.filter((i) => i.status === "pending_cotization"));
      } else {
        // Non-fatal: bridge form will show an empty picker.
        setPending([]);
      }
    });
  }, [planId, productId, reload]);

  return (
    <ModalShell onClose={onClose}>
      <div
        className="panel-pad"
        style={{
          borderBottom: "1px solid var(--border)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h2 className="h2" id="lp-modal-title" style={{ margin: 0 }}>
          Detalhes do planejamento de liquidez
          {detail && (
            <span className="muted" style={{ fontWeight: 400, marginLeft: 8, fontSize: 13 }}>
              · {shortId(detail.plan.fxPartnerUserId)}
            </span>
          )}
        </h2>
        <button className="btn" onClick={onClose} aria-label="Fechar">Fechar</button>
      </div>
      {!detail ? (
        <div className="panel-pad">
          {err ? <div className="banner">{err}</div> : "Carregando…"}
        </div>
      ) : (
      <div className="panel-pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <PlanFieldsPanel detail={detail} />
        <BridgeForm
          planId={planId}
          pending={pending}
          onDone={() => {
            setReload((n) => n + 1);
            onChanged();
          }}
        />
        <h3 className="h2" style={{ fontSize: 14, margin: 0 }}>Alocações de ponte</h3>
        <table className="data">
          <thead>
            <tr>
              <th>Aporte pendente</th>
              <th className="num">Valor</th>
              <th>Status</th>
              <th>Motivo</th>
              <th>Operador</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {detail.bridgeAllocations.map((a) => (
              <tr key={a.id}>
                <td style={{ fontFamily: "monospace", fontSize: 11 }}>
                  {a.investmentRequestId.slice(0, 8)}…
                </td>
                <td className="num">{fmtMoney(a.amountBrl)}</td>
                <td>
                  <span className="tag tag-muted">{a.status}</span>
                </td>
                <td>{a.reason ?? "—"}</td>
                <td>{a.createdBy ?? "—"}</td>
                <td>
                  {(a.status === "planned" || a.status === "used") && (
                    <ReleaseButton
                      allocationId={a.id}
                      onDone={() => {
                        setReload((n) => n + 1);
                        onChanged();
                      }}
                    />
                  )}
                </td>
              </tr>
            ))}
            {detail.bridgeAllocations.length === 0 && (
              <tr>
                <td colSpan={6} className="muted" style={{ textAlign: "center", padding: 16 }}>
                  Nenhuma ponte alocada.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}
    </ModalShell>
  );
}

function ModalShell({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Move focus into the dialog so screen readers announce it and Esc/Tab
    // work as expected. The dialog container is focusable via tabIndex=-1.
    queueMicrotask(() => dialogRef.current?.focus());
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      lastFocusRef.current?.focus?.();
    };
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lp-modal-title"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 17, 26, 0.55)",
        zIndex: 1000,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "5vh 16px",
        overflowY: "auto",
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--bg, #fff)",
          width: "min(960px, 100%)",
          maxHeight: "90vh",
          overflowY: "auto",
          boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
          borderRadius: 8,
          outline: "none",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="panel panel-pad" style={{ background: "#f7f8fc" }}>
      <h3 className="h2" style={{ fontSize: 13, marginTop: 0, marginBottom: 8 }}>
        {title}
      </h3>
      {children}
    </div>
  );
}

function KvTable({ rows }: { rows: Array<[ReactNode, ReactNode]> }) {
  return (
    <table className="data" style={{ marginBottom: 0 }}>
      <tbody>
        {rows.map(([k, v], i) => (
          <tr key={i}>
            <td className="muted" style={{ width: "45%" }}>{k}</td>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MonoId({ value, head = 12 }: { value: string; head?: number }) {
  return (
    <span style={{ fontFamily: "monospace", fontSize: 11 }} title={value}>
      {shortId(value, head)}
    </span>
  );
}

function PlanFieldsPanel({ detail }: { detail: PlanDetail }) {
  const p = detail.plan;
  const need = clampPositive(p.estimatedNetCashNeed);
  const surplus = negToSurplus(p.estimatedNetCashNeed);
  const bridge = Number(p.pendingInvestmentCashAllocatedAsBridge) || 0;
  const hasFinal = Boolean(p.finalBrlAmount);

  // Three operator-facing explanation cases, derived from already-computed
  // backend values (no math performed here — only branching on signs):
  //  1) Sem venda necessária — caixa livre cobre o resgate.
  //  2) Uso de ponte — caixa pendente foi alocado para cobrir parte/total.
  //  3) Venda de LFTS11 — ainda falta caixa após ponte (need > 0).
  let explanation: ReactNode;
  if (need <= 0 && bridge === 0) {
    explanation = (
      <>
        <strong>Sem venda necessária.</strong> O caixa operacional livre
        cobre o valor estimado do resgate. Nenhuma ponte de liquidez foi
        alocada e nenhuma venda de LFTS11 é necessária.
        {surplus > 0 && (
          <> Após este resgate, sobra estimada de <strong>{fmtMoney(surplus.toFixed(2))}</strong> em caixa livre (cálculo por linha, não acumulado).</>
        )}
      </>
    );
  } else if (need <= 0 && bridge > 0) {
    explanation = (
      <>
        <strong>Uso de ponte de liquidez.</strong> Foi alocado{" "}
        <strong>{fmtMoney(bridge.toFixed(2))}</strong> de caixa de aportes
        pendentes como ponte para cobrir este resgate sem precisar vender
        LFTS11. <HelpIcon tip={PONTE_TOOLTIP} /> A ponte é temporária: não
        entra no NAV econômico e deverá ser regularizada na cotização do
        aporte.
      </>
    );
  } else {
    explanation = (
      <>
        <strong>Venda de LFTS11 necessária.</strong> Mesmo considerando o
        caixa livre{bridge > 0 ? <> e a ponte de <strong>{fmtMoney(bridge.toFixed(2))}</strong></> : ""},
        ainda faltam <strong>{fmtMoney(need.toFixed(2))}</strong> para o
        pagamento. Sugestão: vender <strong>{p.suggestedLfts11Qty}</strong> cota(s) de LFTS11
        {p.latestLfts11Price ? <> ao último preço conhecido de {fmtMoney(p.latestLfts11Price)}</> : null}.
      </>
    );
  }

  return (
    <>
      <Section title="Identificação">
        <KvTable
          rows={[
            ["Usuário FX Partner", <MonoId value={p.fxPartnerUserId} head={16} />],
            ["Pedido de resgate", <MonoId value={p.redemptionRequestId} />],
            ["Plano de liquidez", <MonoId value={p.id} />],
            [
              "Resgate a pagar (payable)",
              detail.payable ? (
                <MonoId value={detail.payable.id} />
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>
                  Ainda não criado — será gerado na cotização de{" "}
                  {fmtDate(p.cotizationBusinessDate)}.
                </span>
              ),
            ],
            [
              "Pagamento (payout)",
              detail.payout ? (
                <MonoId value={detail.payout.id} />
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>
                  Pagamento ainda não iniciado.
                </span>
              ),
            ],
          ]}
        />
      </Section>

      <Section title="Datas">
        <KvTable
          rows={[
            [
              <>D solicitação <span className="muted" style={{ fontSize: 10 }}>(pode ser fim de semana/feriado)</span></>,
              fmtDate(p.requestBusinessDate),
            ],
            [
              <>D cotização <span className="muted" style={{ fontSize: 10 }}>(dia útil)</span></>,
              fmtDate(p.cotizationBusinessDate),
            ],
            [
              <>D pagamento esperado <span className="muted" style={{ fontSize: 10 }}>(dia útil)</span></>,
              fmtDate(p.expectedPaymentBusinessDate),
            ],
          ]}
        />
      </Section>

      <Section title="Resgate">
        <KvTable
          rows={[
            ["Unidades solicitadas", p.unitsBlocked],
            ["Unidades bloqueadas", p.unitsBlocked],
            [
              <>Cota usada{hasFinal && <span className="tag tag-muted" style={{ marginLeft: 4 }}>final</span>}</>,
              p.latestOfficialCota ?? "—",
            ],
            ["BRL estimado", fmtMoney(p.estimatedBrlAmount ?? "0")],
            [
              "BRL final",
              hasFinal ? (
                fmtMoney(p.finalBrlAmount!)
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>
                  Ainda estimado — fixado na cotização.
                </span>
              ),
            ],
            [
              "Status do plano",
              <span className={`tag ${STATUS_TAG_CLASS[p.status] ?? "tag-muted"}`}>
                {STATUS_LABEL[p.status] ?? p.status}
              </span>,
            ],
          ]}
        />
      </Section>

      <Section title="Cálculo de liquidez">
        <KvTable
          rows={[
            ["BRL necessário (estimado ou final)", fmtMoney(p.finalBrlAmount ?? p.estimatedBrlAmount ?? "0")],
            ["(−) Caixa operacional livre (snapshot)", fmtMoney(p.freeOperationalCashSnapshot)],
            [
              <>(−) Caixa pendente usado como ponte<HelpIcon tip={PONTE_TOOLTIP} /></>,
              fmtMoney(p.pendingInvestmentCashAllocatedAsBridge),
            ],
            [
              <>(=) Venda necessária de LFTS11 (BRL) <span className="muted" style={{ fontSize: 10 }}>linha, não acumulado</span></>,
              need > 0 ? (
                fmtMoney(need.toFixed(2))
              ) : (
                <span>
                  {fmtMoney("0")}{" "}
                  {surplus > 0 && (
                    <span
                      className="muted"
                      style={{ fontSize: 11, marginLeft: 4 }}
                      title="Sobra calculada para esta linha apenas. Cada resgate é avaliado isoladamente contra o snapshot de caixa — não há subtração acumulada entre linhas."
                    >
                      (+{fmtMoney(surplus.toFixed(2))} sobra na linha)
                    </span>
                  )}
                </span>
              ),
            ],
            ["Último preço LFTS11 conhecido", p.latestLfts11Price ? fmtMoney(p.latestLfts11Price) : "—"],
            ["Qtd. LFTS11 sugerida para venda", String(p.suggestedLfts11Qty)],
          ]}
        />
      </Section>

      <Section title="Explicação">
        <div style={{ fontSize: 13, lineHeight: 1.5 }}>{explanation}</div>
      </Section>

      {detail.payable && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span className="muted" style={{ fontSize: 12 }}>Atalhos:</span>
          <a className="btn" href={`/resgates-a-pagar`}>Ver resgate a pagar</a>
          {detail.payout && (
            <a className="btn" href={`/pagamentos-manuais#${detail.payout.id}`}>
              Ver pagamento
            </a>
          )}
        </div>
      )}
    </>
  );
}

function BridgeForm({
  planId,
  pending,
  onDone,
}: {
  planId: string;
  pending: PendingInvestment[];
  onDone: () => void;
}) {
  const [invId, setInvId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.post(
        `/liquidity-plans/${planId}/bridge-allocate`,
        {
          investmentRequestId: invId,
          amountBrl: amount,
          clientSubmissionId: newSubmissionId(),
          reason: reason || null,
        },
      );
      setMsg("Ponte alocada com sucesso.");
      setAmount("");
      setReason("");
      onDone();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel panel-pad" style={{ background: "#f7f8fc" }}>
      <h3 className="h2" style={{ fontSize: 14, marginTop: 0 }}>
        Alocar ponte de liquidez (aporte pendente)
      </h3>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 2fr auto", gap: 8 }}>
        <select className="select" value={invId} onChange={(e) => setInvId(e.target.value)}>
          <option value="">— escolha aporte pendente —</option>
          {pending.map((p) => (
            <option key={p.id} value={p.id}>
              {p.fxPartnerUserId} · {fmtMoney(p.brlAmount)} · {fmtDate(p.requestBusinessDate)}
            </option>
          ))}
        </select>
        <input
          className="select"
          type="number"
          step="0.01"
          placeholder="Valor R$"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <input
          className="select"
          type="text"
          placeholder="Motivo (opcional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button
          className="btn btn-primary"
          onClick={submit}
          disabled={busy || !invId || !amount}
        >
          {busy ? "Alocando…" : "Alocar"}
        </button>
      </div>
      {msg && <div className="banner banner-info" style={{ marginTop: 8 }}>{msg}</div>}
      {err && <div className="banner" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  );
}

function ReleaseButton({
  allocationId,
  onDone,
}: {
  allocationId: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const click = async () => {
    const reason = window.prompt("Motivo da liberação?");
    if (!reason) return;
    setBusy(true);
    try {
      await api.post(
        `/liquidity-bridge-allocations/${allocationId}/release`,
        { reason, clientSubmissionId: newSubmissionId() },
      );
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="btn" onClick={click} disabled={busy}>
      {busy ? "…" : "Liberar"}
    </button>
  );
}
