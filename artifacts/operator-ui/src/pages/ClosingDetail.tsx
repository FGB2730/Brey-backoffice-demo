import { useEffect, useState } from "react";
import { Link, useRoute } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, csvUrl, friendlyError, type NavSnapshotDetail } from "@/lib/api";
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { translateClosingStatus, translateLineLabel, translateLineType } from "@/lib/i18n";

export default function ClosingDetail() {
  const [, params] = useRoute("/closings/:date");
  const date = params?.date;
  return (
    <RequireProduct>
      {(pid) => (date ? <Inner productId={pid} businessDate={date} /> : null)}
    </RequireProduct>
  );
}

function Inner({ productId, businessDate }: { productId: string; businessDate: string }) {
  const [detail, setDetail] = useState<NavSnapshotDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    api
      .get<NavSnapshotDetail>(`/nav-snapshots/${businessDate}?productId=${productId}`)
      .then(setDetail)
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, businessDate]);

  if (err) return <div className="banner">{err}</div>;
  if (!detail) return <div className="panel panel-pad muted">Carregando…</div>;
  const s = detail.snapshot;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Fechamento · {fmtDate(s.businessDate)}</h1>
        <Link className="btn" href={`/nav?date=${s.businessDate}`}>Abrir visão NAV →</Link>
      </div>

      <div className="panel panel-pad">
        <h2 className="h2">Campos do fechamento (11)</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, 1fr)",
            gap: "6px 24px",
            marginTop: 10,
          }}
        >
          {[
            ["1. NAV econômico pré-batch", fmtMoney(s.preBatchEconomicNav)],
            ["2. Cotas em circulação (antes)", fmtNumber(s.unitsOutstandingBeforeBatch)],
            ["3. Cota oficial", fmtNumber(s.officialCota)],
            ["4. NAV econômico pós-batch", fmtMoney(s.postBatchEconomicNav)],
            ["5. Cotas em circulação (depois)", fmtNumber(s.unitsOutstandingAfterBatch)],
            ["6. Provisão de taxa do dia", fmtMoney(s.feeProvisionToday)],
            ["7. Valor investido (batch)", fmtMoney(s.batchInvestmentAmount)],
            ["8. Cotas emitidas (batch)", fmtNumber(s.batchUnitsIssued)],
            ["9. Valor resgatado (batch)", fmtMoney(s.batchRedemptionAmount)],
            ["10. Cotas queimadas (batch)", fmtNumber(s.batchUnitsBurned)],
            [
              "11. Resgates a pagar criados / exclusão pendente liberada",
              `${fmtMoney(s.redemptionsPayableCreated)} / ${fmtMoney(s.pendingInvestmentExclusionReleased)}`,
            ],
          ].map(([k, v]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>{k}</span>
              <span className="mono" style={{ fontWeight: 600 }}>{v}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <h2 className="h2">Linhas de breakdown do NAV ({detail.breakdownLines.length})</h2>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Rótulo</th>
              <th>Tipo</th>
              <th>Incluída no NAV</th>
              <th>Relacionada</th>
              <th className="num">Valor</th>
            </tr>
          </thead>
          <tbody>
            {detail.breakdownLines.map((l) => (
              <tr key={l.id}>
                <td>{translateLineLabel(l.label)}</td>
                <td><span className="tag tag-muted">{translateLineType(l.lineType)}</span></td>
                <td>
                  {l.includedInNav
                    ? <span className="tag tag-included">incluída</span>
                    : <span className="tag tag-excluded">excluída</span>}
                </td>
                <td className="mono" style={{ fontSize: 11 }}>
                  {l.relatedEntityType ? `${l.relatedEntityType}:${l.relatedEntityId?.slice(0, 8)}` : "—"}
                </td>
                <td className="num">{fmtMoney(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail.calculationRun && (
        <div className="panel panel-pad">
          <h2 className="h2">Procedência do cálculo</h2>
          <div className="kv" style={{ maxWidth: 700, marginTop: 8 }}>
            <span className="k">Id da execução</span><span className="v" style={{ fontSize: 11 }}>{detail.calculationRun.id}</span>
            <span className="k">Versão do engine</span><span className="v">{detail.calculationRun.engineVersion}</span>
            <span className="k">Status</span><span className="v" style={{ fontFamily: "inherit" }}>{translateClosingStatus(detail.calculationRun.status)}</span>
            <span className="k">Iniciado</span><span className="v">{fmtDateTime(detail.calculationRun.startedAt)}</span>
            <span className="k">Finalizado</span><span className="v">{fmtDateTime(detail.calculationRun.finishedAt)}</span>
            <span className="k">Executado por</span><span className="v">{detail.calculationRun.startedBy ?? "—"}</span>
            <span className="k">Hash de entrada</span><span className="v" style={{ fontSize: 11 }}>{detail.calculationRun.inputHash}</span>
            <span className="k">Hash de saída</span><span className="v" style={{ fontSize: 11 }}>{detail.calculationRun.outputHash ?? "—"}</span>
          </div>
        </div>
      )}

      <div>
        <a className="btn" href={csvUrl(`/nav-snapshots?productId=${productId}`)}>
          Exportar snapshots NAV (CSV)
        </a>
      </div>
    </div>
  );
}
