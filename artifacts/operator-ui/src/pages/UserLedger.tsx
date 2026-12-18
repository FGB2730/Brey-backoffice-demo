import { useEffect, useState } from "react";
import { Link, useRoute } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type LedgerResponse } from "@/lib/api";
import { fmtDate, fmtDateTime, fmtNumber } from "@/lib/format";
import { translateMovementType } from "@/lib/i18n";

export default function UserLedger() {
  const [, params] = useRoute("/positions/:userId");
  const userId = params?.userId ? decodeURIComponent(params.userId) : null;
  return (
    <RequireProduct>
      {(pid) => (userId ? <Inner productId={pid} fxPartnerUserId={userId} /> : null)}
    </RequireProduct>
  );
}

function Inner({ productId, fxPartnerUserId }: { productId: string; fxPartnerUserId: string }) {
  const [data, setData] = useState<LedgerResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    api
      .get<LedgerResponse>(`/ledger/${encodeURIComponent(fxPartnerUserId)}?productId=${productId}`)
      .then(setData)
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, fxPartnerUserId]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div>
        <Link className="btn" href="/positions">← Voltar para posições</Link>
      </div>
      <h1 className="h1">Razão do usuário · <span className="mono">{fxPartnerUserId}</span></h1>

      <div className="banner banner-info">
        O snapshot abaixo é <strong>derivado do livro-razão</strong> (soma dos deltas assinados).
        A lista de movimentações é a fonte autoritativa; a linha de snapshot em
        <code> fx_partner_user_positions_snapshot</code> é uma projeção em cache dessas movimentações.
      </div>

      {err && <div className="banner">{err}</div>}

      {data && (
        <>
          <div className="panel panel-pad">
            <h2 className="h2">Totais derivados</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginTop: 8 }}>
              <Tile label="Cotas em circulação" value={fmtNumber(data.derived.unitsOutstanding)} />
              <Tile label="Cotas bloqueadas" value={fmtNumber(data.derived.unitsBlocked)} />
              <Tile label="Cotas disponíveis" value={fmtNumber(data.derived.unitsAvailable)} />
            </div>
          </div>

          <div className="panel">
            <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
              <h2 className="h2">Histórico de movimentações ({data.movements.length})</h2>
            </div>
            <table className="data">
              <thead>
                <tr>
                  <th>Data útil</th>
                  <th>Tipo</th>
                  <th className="num">Δ em circulação</th>
                  <th className="num">Δ bloqueadas</th>
                  <th className="num">Cota usada</th>
                  <th>Motivo / origem</th>
                  <th>Criado em</th>
                  <th>Por</th>
                </tr>
              </thead>
              <tbody>
                {data.movements.map((m) => (
                  <tr key={m.id}>
                    <td className="mono">{fmtDate(m.businessDate)}</td>
                    <td><span className="tag tag-muted">{translateMovementType(m.movementType)}</span></td>
                    <td className="num">{fmtNumber(m.unitsDeltaOutstanding)}</td>
                    <td className="num">{fmtNumber(m.unitsDeltaBlocked)}</td>
                    <td className="num">{m.cotaUsed ? fmtNumber(m.cotaUsed) : "—"}</td>
                    <td style={{ fontSize: 12 }}>
                      {m.reason ?? "—"}
                      {m.relatedEntityType && (
                        <span className="muted" style={{ marginLeft: 6 }}>
                          ({m.relatedEntityType}:{m.relatedEntityId?.slice(0, 8)})
                        </span>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: 11 }}>{fmtDateTime(m.createdAt)}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{m.createdBy ?? "—"}</td>
                  </tr>
                ))}
                {data.movements.length === 0 && (
                  <tr><td colSpan={8} className="muted" style={{ padding: 24, textAlign: "center" }}>
                    Sem movimentações.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ padding: 10, border: "1px solid var(--border)", borderRadius: 6, background: "var(--panel-alt)" }}>
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 4, color: "var(--brand-strong)" }}>{value}</div>
    </div>
  );
}
