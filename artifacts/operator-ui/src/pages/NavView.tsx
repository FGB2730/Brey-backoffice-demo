import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import {
  api,
  csvUrl,
  friendlyError,
  type ClosingInputs,
  type ClosingListItem,
  type NavSnapshotDetail,
} from "@/lib/api";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import {
  translateCashAccountKind,
  translateCashAccountName,
  translateLineLabel,
  translateLineType,
} from "@/lib/i18n";

export default function NavView() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [dates, setDates] = useState<ClosingListItem[]>([]);
  const [businessDate, setBusinessDate] = useState<string>(() => {
    const u = new URL(window.location.href);
    return u.searchParams.get("date") ?? "";
  });
  const [detail, setDetail] = useState<NavSnapshotDetail | null>(null);
  const [physical, setPhysical] = useState<ClosingInputs | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ items: ClosingListItem[] }>(`/closings?productId=${productId}`)
      .then((r) => {
        setDates(r.items);
        if (!businessDate && r.items.length > 0) setBusinessDate(r.items[0].businessDate);
      })
      .catch((e: unknown) => setErr(friendlyError(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  useEffect(() => {
    if (!businessDate) return;
    setErr(null);
    api
      .get<NavSnapshotDetail>(`/nav-snapshots/${businessDate}?productId=${productId}`)
      .then(setDetail)
      .catch((e: unknown) => {
        setErr(friendlyError(e));
        setDetail(null);
      });
    api
      .get<ClosingInputs>(`/closing-inputs?productId=${productId}&businessDate=${businessDate}`)
      .then(setPhysical)
      .catch(() => setPhysical(null));
  }, [productId, businessDate]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Visão NAV</h1>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label className="muted">Data de fechamento:</label>
          <select
            className="select"
            value={businessDate}
            onChange={(e) => setBusinessDate(e.target.value)}
            style={{ minWidth: 180 }}
          >
            {dates.length === 0 && <option value="">— sem fechamentos —</option>}
            {dates.map((d) => (
              <option key={d.businessDate} value={d.businessDate}>{fmtDate(d.businessDate)}</option>
            ))}
          </select>
          <a className="btn" href={csvUrl(`/nav-snapshots?productId=${productId}`)}>Exportar CSV</a>
        </div>
      </div>

      <div className="banner banner-info">
        Duas visões do mesmo fechamento. <strong>Carteira física</strong> mostra o que o
        produto literalmente possui (caixa por conta + ativos com último preço de
        fechamento). <strong>NAV econômico</strong> mostra todas as linhas que entram (ou
        ficam de fora) do NAV oficial, com o motivo da exclusão visível.
      </div>

      {err && <div className="banner">{err}</div>}

      {dates.length === 0 && !err && (
        <div className="empty-state">
          <h2 className="h2" style={{ marginBottom: 6 }}>Nenhum fechamento ainda</h2>
          <p className="muted" style={{ margin: 0 }}>
            Execute o primeiro <strong>Fechamento de cota</strong> na tela de
            fechamentos para gerar o snapshot de NAV. Após o primeiro fechamento,
            esta tela exibirá a carteira física e o NAV econômico lado a lado.
          </p>
        </div>
      )}

      {!businessDate && dates.length > 0 && (
        <div className="empty-state">
          <p className="muted" style={{ margin: 0 }}>Selecione uma data acima para visualizar o NAV.</p>
        </div>
      )}

      {detail && (
        <div className="panel panel-pad">
          <h2 className="h2">Valores principais · {fmtDate(detail.snapshot.businessDate)}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginTop: 8 }}>
            <Tile label="NAV econômico pré-batch" value={fmtMoney(detail.snapshot.preBatchEconomicNav)} />
            <Tile label="NAV econômico pós-batch" value={fmtMoney(detail.snapshot.postBatchEconomicNav)} />
            <Tile label="Cota oficial" value={fmtNumber(detail.snapshot.officialCota)} />
            <Tile label="Provisão de taxa do dia" value={fmtMoney(detail.snapshot.feeProvisionToday)} />
          </div>
        </div>
      )}

      {businessDate && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <PhysicalPanel physical={physical} businessDate={businessDate} />
          <EconomicPanel detail={detail} />
        </div>
      )}
    </div>
  );
}

function PhysicalPanel({ physical, businessDate }: { physical: ClosingInputs | null; businessDate: string }) {
  return (
    <div className="panel">
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
        <h2 className="h2">Carteira física</h2>
        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
          Caixa e ativos efetivamente detidos · preços de fechamento de{businessDate ? ` ${fmtDate(businessDate)}` : " (selecione uma data acima)"}
        </div>
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Item</th>
            <th>Tipo</th>
            <th className="num">Quantidade</th>
            <th className="num">Preço fechamento</th>
            <th className="num">Saldo BRL</th>
          </tr>
        </thead>
        <tbody>
          {physical?.cashAccounts.map((c) => (
            <tr key={`cash-${c.id}`}>
              <td>{translateCashAccountName(c.name)}</td>
              <td><span className="tag tag-muted">caixa · {translateCashAccountKind(c.kind)}</span></td>
              <td className="num muted">—</td>
              <td className="num muted">—</td>
              <td className="num">{fmtMoney(c.currentBalance)}</td>
            </tr>
          ))}
          {physical?.assetPositions.map((a) => (
            <tr key={`pos-${a.ticker}`}>
              <td className="mono">{a.ticker}</td>
              <td><span className="tag tag-muted">posição de ativo</span></td>
              <td className="num">{fmtNumber(a.quantity)}</td>
              <td className="num">
                {a.closePrice == null
                  ? <span className="tag tag-warn">preço faltando</span>
                  : fmtNumber(a.closePrice)}
              </td>
              <td className="num muted">—</td>
            </tr>
          ))}
          {physical && physical.cashAccounts.length === 0 && physical.assetPositions.length === 0 && (
            <tr><td colSpan={5} className="muted" style={{ padding: 20, textAlign: "center" }}>
              Sem dados físicos.
            </td></tr>
          )}
          {!physical && businessDate && (
            <tr><td colSpan={5} className="muted" style={{ padding: 20, textAlign: "center" }}>
              Sem dados físicos disponíveis para esta data.
            </td></tr>
          )}
        </tbody>
      </table>
      <div className="panel-pad muted" style={{ fontSize: 11, borderTop: "1px solid var(--border)" }}>
        O valor a mercado de cada ativo é calculado pelo engine durante o fechamento
        e aparece como linha do NAV econômico ao lado.
      </div>
    </div>
  );
}

function EconomicPanel({ detail }: { detail: NavSnapshotDetail | null }) {
  return (
    <div className="panel">
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
        <h2 className="h2">NAV econômico</h2>
        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
          Linhas do breakdown · incluída no NAV oficial ou excluída (com motivo)
        </div>
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Rótulo</th>
            <th>Tipo</th>
            <th>Marcação</th>
            <th className="num">Valor</th>
          </tr>
        </thead>
        <tbody>
          {detail?.breakdownLines.map((l) => (
            <tr key={l.id}>
              <td>{translateLineLabel(l.label)}</td>
              <td><span className="tag tag-muted">{translateLineType(l.lineType)}</span></td>
              <td>
                {l.includedInNav
                  ? <span className="tag tag-included">incluída no NAV</span>
                  : <span className="tag tag-excluded">{inclusionReason(l.lineType)}</span>}
              </td>
              <td className="num">{fmtMoney(l.amount)}</td>
            </tr>
          ))}
          {(!detail || detail.breakdownLines.length === 0) && (
            <tr><td colSpan={4} className="muted" style={{ padding: 20, textAlign: "center" }}>
              Sem linhas para este snapshot.
            </td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function inclusionReason(lineType: string): string {
  switch (lineType) {
    case "pending_investment_exclusion":
    case "pending_allocation":
      return "excluída · alocação pendente";
    case "redemption_payable":
      return "excluída · resgate a pagar";
    case "fee_provision":
      return "excluída · provisão de taxa";
    case "fee_payable":
      return "excluída · taxa a pagar";
    default:
      return "excluída";
  }
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ padding: 10, border: "1px solid var(--border)", borderRadius: 6, background: "var(--panel-alt)" }}>
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <div className="mono" style={{ fontSize: 16, fontWeight: 700, marginTop: 4, color: "var(--brand-strong)" }}>{value}</div>
    </div>
  );
}
