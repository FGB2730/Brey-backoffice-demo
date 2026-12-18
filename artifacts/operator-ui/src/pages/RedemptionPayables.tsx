import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, csvUrl } from "@/lib/api";
import { fmtDate, fmtMoney } from "@/lib/format";

type Payable = {
  id: string;
  redemptionRequestId: string;
  fxPartnerUserId: string;
  brlAmount: string;
  createdAtBusinessDate: string;
  status: string;
  payoutStatus: string | null;
  payoutId: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  open: "Aberto",
  payment_in_progress: "Pagamento em curso",
  paid: "Pago",
  reconciled: "Conciliado",
  cancelled: "Cancelado",
  cancelled_exception: "Cancelado (excepcional)",
};

const PAYOUT_STATUS_LABEL: Record<string, string> = {
  ready_to_send: "Pronto para envio",
  sent_to_fx_partner: "Enviado",
  processing: "Processando",
  paid: "Pago",
  failed: "Falha",
  cancelled: "Cancelado",
  reconciled: "Conciliado",
};

function shortId(id: string, head = 8): string {
  return id.length > head + 2 ? `${id.slice(0, head)}…` : id;
}

export default function RedemptionPayablesPage() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [items, setItems] = useState<Payable[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("");

  useEffect(() => {
    setErr(null);
    const q = filter ? `&status=${filter}` : "";
    api
      .get<{ items: Payable[] }>(`/redemption-payables?productId=${productId}${q}`)
      .then((r) => setItems(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, filter]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 className="h1" style={{ margin: 0 }}>Resgates a Pagar</h1>
      <div className="banner banner-info">
        Cada linha representa um <strong>passivo de resgate</strong> criado no
        fechamento de cota (cotização). O valor BRL é{" "}
        <strong>imutável</strong>; somente o status muda conforme o pagamento.
      </div>
      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div
          className="panel-pad"
          style={{
            borderBottom: "1px solid var(--border)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label className="sb-label" style={{ margin: 0 }}>Filtro:</label>
            <select className="select" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">Todos</option>
              <option value="open">Abertos</option>
              <option value="payment_in_progress">Pgto. em curso</option>
              <option value="paid">Pagos</option>
              <option value="reconciled">Conciliados</option>
              <option value="cancelled">Cancelados</option>
              <option value="cancelled_exception">Cancelados (excepcional)</option>
            </select>
          </div>
          <a
            className="btn"
            href={csvUrl(`/redemption-payables?productId=${productId}${filter ? `&status=${filter}` : ""}`)}
            target="_blank"
            rel="noreferrer"
          >
            Exportar CSV
          </a>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Data de criação</th>
              <th>Usuário</th>
              <th className="num">Valor BRL</th>
              <th>Status do passivo</th>
              <th>Status do pagamento</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id}>
                <td>{fmtDate(p.createdAtBusinessDate)}</td>
                <td>
                  <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.2 }}>
                    <span style={{ fontWeight: 500 }} title={p.fxPartnerUserId}>
                      {shortId(p.fxPartnerUserId)}
                    </span>
                    <span
                      className="muted"
                      style={{ fontSize: 10, fontFamily: "monospace" }}
                      title={`FX Partner ID: ${p.fxPartnerUserId}`}
                    >
                      FX Partner · {p.fxPartnerUserId}
                    </span>
                  </div>
                </td>
                <td className="num">{fmtMoney(p.brlAmount)}</td>
                <td>
                  <span className="tag tag-muted">
                    {STATUS_LABEL[p.status] ?? p.status}
                  </span>
                </td>
                <td>
                  {p.payoutStatus ? (
                    <span className="tag tag-muted">
                      {PAYOUT_STATUS_LABEL[p.payoutStatus] ?? p.payoutStatus}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  {p.payoutId && (
                    <a className="btn" href={`/pagamentos-manuais#${p.payoutId}`}>
                      Ver payout
                    </a>
                  )}
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted" style={{ padding: 20, textAlign: "center" }}>
                  Nenhum passivo de resgate.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
