import { useEffect, useState } from "react";
import { Link } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, csvUrl, friendlyError, type ClosingListItem } from "@/lib/api";
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";

export default function ClosingsPage() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [items, setItems] = useState<ClosingListItem[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    api
      .get<{ items: ClosingListItem[] }>(`/closings?productId=${productId}`)
      .then((r) => setItems(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Fechamentos</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <a className="btn" href={csvUrl(`/nav-snapshots?productId=${productId}`)}>
            Exportar snapshots NAV (CSV)
          </a>
          <Link className="btn btn-primary" href="/closings/new">Executar novo fechamento</Link>
        </div>
      </div>

      {err && <div className="banner">Erro: {err}</div>}

      <div className="panel">
        <table className="data">
          <thead>
            <tr>
              <th>Data útil</th>
              <th>Status</th>
              <th>Fechado por</th>
              <th>Fechado em</th>
              <th className="num">Cota oficial</th>
              <th className="num">NAV pós-batch</th>
              <th className="num">Cotas em circulação</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.businessDate}>
                <td className="mono">{fmtDate(c.businessDate)}</td>
                <td>
                  <span className={`tag ${c.status === "closed" ? "tag-included" : "tag-muted"}`}>
                    {translateStatus(c.status)}
                  </span>
                </td>
                <td>{c.closedBy ?? "—"}</td>
                <td className="mono" style={{ fontSize: 12 }}>{fmtDateTime(c.closedAt)}</td>
                <td className="num">{fmtNumber(c.officialCota)}</td>
                <td className="num">{fmtMoney(c.postBatchEconomicNav)}</td>
                <td className="num">{fmtNumber(c.unitsOutstandingAfterBatch)}</td>
                <td><Link className="btn" href={`/closings/${c.businessDate}`}>Detalhes</Link></td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr><td colSpan={8} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Nenhum fechamento ainda. Execute um para popular esta lista.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function translateStatus(s: string): string {
  switch (s) {
    case "closed": return "fechado";
    case "open": return "aberto";
    case "dry_run": return "simulação";
    case "blocked": return "bloqueado";
    case "already_closed": return "já fechado";
    default: return s;
  }
}
