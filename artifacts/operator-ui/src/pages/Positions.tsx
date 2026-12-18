import { useEffect, useState } from "react";
import { Link } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, csvUrl, friendlyError, type PositionRow } from "@/lib/api";
import { fmtNumber } from "@/lib/format";

export default function Positions() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [rows, setRows] = useState<PositionRow[]>([]);
  const [, setNote] = useState<string>("");
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    setErr(null);
    api
      .get<{ items: PositionRow[]; note: string }>(`/positions?productId=${productId}`)
      .then((r) => { setRows(r.items); setNote(r.note); })
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId]);

  const q = filter.trim().toLowerCase();
  const filtered = q
    ? rows.filter((r) =>
        r.fxPartnerUserId.toLowerCase().includes(q) ||
        (r.userName ?? "").toLowerCase().includes(q) ||
        (r.userDocument ?? "").toLowerCase().includes(q),
      )
    : rows;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Posições</h1>
        <a className="btn" href={csvUrl(`/positions?productId=${productId}`)}>Exportar CSV</a>
      </div>

      <div className="banner banner-info">
        <strong>O snapshot é derivado do livro-razão de cotas.</strong> Abra qualquer usuário
        para ver o histórico de movimentações que produziu estes números.
      </div>

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <input
            className="input"
            placeholder="Filtrar por nome, CPF ou ID FX Partner…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{ width: 360 }}
          />
          <span className="muted" style={{ marginLeft: 12 }}>
            {filtered.length} de {rows.length} usuários
          </span>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Usuário</th>
              <th>CPF</th>
              <th>ID FX Partner</th>
              <th className="num">Cotas totais</th>
              <th className="num">Cotas bloqueadas</th>
              <th className="num">Cotas disponíveis</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.fxPartnerUserId}>
                <td>{r.userName ?? <span className="muted">— sem cadastro —</span>}</td>
                <td className="mono" style={{ fontSize: 12 }}>{r.userDocument ?? "—"}</td>
                <td className="mono" style={{ fontSize: 11 }}>{r.fxPartnerUserId}</td>
                <td className="num">{fmtNumber(r.unitsTotal)}</td>
                <td className="num">{fmtNumber(r.unitsBlocked)}</td>
                <td className="num">{fmtNumber(r.unitsAvailable)}</td>
                <td>
                  <Link className="btn" href={`/positions/${encodeURIComponent(r.fxPartnerUserId)}`}>Ver movimentos</Link>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={7} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Nenhum usuário encontrado.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
