import { useEffect, useState } from "react";
import { Link } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type RedemptionRequest } from "@/lib/api";
import { fmtDate, fmtDateTimeBR, fmtMoney, fmtNumber } from "@/lib/format";
import { translateRedemptionStatus } from "@/lib/i18n";

export default function Redemptions() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [rows, setRows] = useState<RedemptionRequest[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api
      .get<{ items: RedemptionRequest[] }>(`/redemption-requests?productId=${productId}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, reload]);

  const filtered = statusFilter === "all" ? rows : rows.filter((r) => r.status === statusFilter);

  async function cancel(id: string) {
    if (!confirm("Confirmar cancelamento deste resgate? Esta ação só é permitida antes da cotização.")) return;
    try {
      await api.post(`/redemption-requests/${id}/cancel`, { productId });
      setReload((n) => n + 1);
    } catch (e) {
      alert(friendlyError(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Resgates</h1>
        <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">Todos os status</option>
          <option value="received">Recebidos</option>
          <option value="blocked">Cotas bloqueadas</option>
          <option value="cotized">Cotizados</option>
          <option value="payable_created">A pagar</option>
          <option value="paid">Pagos</option>
          <option value="cancelled">Cancelados</option>
        </select>
      </div>

      <div className="banner banner-info">
        Pedidos de resgate. As cotas são bloqueadas no recebimento do pedido e
        queimadas apenas após a cotização oficial. O cancelamento só é permitido
        antes da cotização (status <em>recebido</em> ou <em>cotas bloqueadas</em>).
      </div>

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <span className="muted">{filtered.length} resgate(s)</span>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Usuário</th>
              <th>CPF</th>
              <th className="num">Cotas solicitadas</th>
              <th>D solicitação</th>
              <th>D cotização</th>
              <th>D pagamento</th>
              <th>Status</th>
              <th className="num">Cota usada</th>
              <th className="num">Valor a pagar</th>
              <th>Cotizado em</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const canCancel = r.status === "received" || r.status === "blocked";
              return (
                <tr key={r.id}>
                  <td>
                    <Link href={`/positions/${r.fxPartnerUserId}`}>
                      {r.userName ?? <span className="muted">— sem cadastro —</span>}
                    </Link>
                    <div className="mono muted" style={{ fontSize: 10 }}>{r.fxPartnerUserId}</div>
                  </td>
                  <td className="mono" style={{ fontSize: 12 }}>{r.userDocument ?? "—"}</td>
                  <td className="num">{fmtNumber(r.unitsRequested)}</td>
                  <td className="mono">{fmtDate(r.requestBusinessDate)}</td>
                  <td className="mono">{fmtDate(r.cotizationBusinessDate)}</td>
                  <td className="mono">{fmtDate(r.paymentBusinessDate)}</td>
                  <td>
                    <span className={`tag ${tagFor(r.status)}`}>{translateRedemptionStatus(r.status)}</span>
                  </td>
                  <td className="num">{fmtNumber(r.cotaUsed)}</td>
                  <td className="num">{fmtMoney(r.brlAmountDue)}</td>
                  <td className="mono" style={{ fontSize: 11 }}>{r.cotizedAt ? fmtDateTimeBR(r.cotizedAt) : "—"}</td>
                  <td>
                    {canCancel
                      ? <button className="btn" onClick={() => cancel(r.id)}>Cancelar</button>
                      : <span className="muted" style={{ fontSize: 11 }}>—</span>}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr><td colSpan={11} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Nenhum resgate registrado para este produto. Quando o FX Partner enviar
                um evento de resgate, ele aparecerá aqui automaticamente.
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
    case "paid":
    case "reconciled":
      return "tag-included";
    case "cancelled":
    case "rejected":
      return "tag-excluded";
    case "received":
    case "blocked":
      return "tag-warn";
    case "cotized":
    case "payable_created":
      return "tag-info";
    default: return "tag-muted";
  }
}
