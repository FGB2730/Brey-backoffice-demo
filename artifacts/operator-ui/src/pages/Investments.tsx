import { useEffect, useState } from "react";
import { Link } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type InvestmentRequest } from "@/lib/api";
import { fmtDate, fmtDateTimeBR, fmtMoney, fmtNumber } from "@/lib/format";
import { translateInvestmentStatus } from "@/lib/i18n";

export default function Investments() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [rows, setRows] = useState<InvestmentRequest[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");

  useEffect(() => {
    api
      .get<{ items: InvestmentRequest[] }>(`/investment-requests?productId=${productId}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId]);

  const filtered = statusFilter === "all" ? rows : rows.filter((r) => r.status === statusFilter);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Aportes</h1>
        <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">Todos os status</option>
          <option value="received">Recebidos</option>
          <option value="pending_cotization">Aguardando cotização</option>
          <option value="cotized">Cotizados</option>
          <option value="rejected">Rejeitados</option>
        </select>
      </div>

      <div className="banner banner-info">
        Pedidos de aporte derivados dos eventos FX Partner. Cada pedido fica aguardando até
        a data de cotização ser fechada; nesse momento o engine emite cotas usando a
        cota oficial do dia.
      </div>

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <span className="muted">{filtered.length} aporte(s)</span>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Usuário</th>
              <th>CPF</th>
              <th className="num">Valor BRL</th>
              <th>D solicitação</th>
              <th>D cotização</th>
              <th>Status</th>
              <th className="num">Cota usada</th>
              <th className="num">Cotas emitidas</th>
              <th>Cotizado em</th>
              <th>Auditoria</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                <td>
                  <div>{r.userName ?? <span className="muted">— sem cadastro —</span>}</div>
                  <div className="mono muted" style={{ fontSize: 10 }}>{r.fxPartnerUserId}</div>
                </td>
                <td className="mono" style={{ fontSize: 12 }}>{r.userDocument ?? "—"}</td>
                <td className="num">{fmtMoney(r.brlAmount)}</td>
                <td className="mono">{fmtDate(r.requestBusinessDate)}</td>
                <td className="mono">{fmtDate(r.cotizationBusinessDate)}</td>
                <td>
                  <span className={`tag ${tagFor(r.status)}`}>{translateInvestmentStatus(r.status)}</span>
                </td>
                <td className="num">{fmtNumber(r.cotaUsed)}</td>
                <td className="num">{fmtNumber(r.unitsIssued)}</td>
                <td className="mono" style={{ fontSize: 11 }}>{r.cotizedAt ? fmtDateTimeBR(r.cotizedAt) : "—"}</td>
                <td><Link href={`/audit?q=${r.id}`} className="btn">Trilha</Link></td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={10} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Nenhum aporte registrado para este produto. Quando o FX Partner enviar
                um evento de aporte, ele aparecerá aqui automaticamente.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function tagFor(status: string): string {
  switch (status) {
    case "cotized": return "tag-included";
    case "rejected": return "tag-excluded";
    case "pending_cotization":
    case "received":
      return "tag-warn";
    default: return "tag-muted";
  }
}
