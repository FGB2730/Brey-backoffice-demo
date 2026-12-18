import { useEffect, useState } from "react";
import { Link } from "wouter";
import { RequireProduct } from "@/components/Shell";
import { api, csvUrl, friendlyError, type CotaHistoryRow } from "@/lib/api";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

export default function CotaHistory() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [rows, setRows] = useState<CotaHistoryRow[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    api
      .get<{ items: CotaHistoryRow[] }>(`/cota-history?productId=${productId}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Histórico de cotas</h1>
        <a className="btn" href={csvUrl(`/cota-history?productId=${productId}`)}>Exportar CSV</a>
      </div>

      <div className="banner banner-info">
        Valor oficial da cota em cada fechamento, junto com o NAV econômico
        pós-batch e o total de cotas em circulação. A cota é calculada pelo
        engine no fechamento e armazenada pelo backend — nenhum cálculo é
        feito nesta tela.
      </div>

      {err && <div className="banner">{err}</div>}

      {rows.length >= 2 && <CotaChart rows={rows} />}

      <div className="panel">
        <table className="data">
          <thead>
            <tr>
              <th>Data útil</th>
              <th className="num">Valor da cota</th>
              <th className="num">NAV econômico pós-batch</th>
              <th className="num">Cotas em circulação (pós-batch)</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.businessDate}>
                <td className="mono">{fmtDate(r.businessDate)}</td>
                <td className="num">{fmtNumber(r.cotaValue)}</td>
                <td className="num">{fmtMoney(r.postBatchEconomicNav)}</td>
                <td className="num">{fmtNumber(r.unitsOutstandingAfterBatch)}</td>
                <td>
                  <Link className="btn" href={`/closings/${r.businessDate}`}>Abrir fechamento</Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={5} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Sem histórico de cotas ainda. Execute o primeiro fechamento na tela <strong>Fechamento de cota</strong>.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CotaChart({ rows }: { rows: CotaHistoryRow[] }) {
  // Reverse so the chart is left→right chronological (rows arrive newest first).
  const ordered = [...rows].reverse();
  const W = 880, H = 220, PAD_L = 72, PAD_R = 12, PAD_T = 14, PAD_B = 28;
  const xs = ordered.map((_, i) => i);
  const ys = ordered.map((r) => Number(r.cotaValue));
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const ySpan = yMax - yMin || 1;
  const xMax = Math.max(1, xs.length - 1);
  const px = (i: number) => PAD_L + (i / xMax) * (W - PAD_L - PAD_R);
  const py = (v: number) => PAD_T + (1 - (v - yMin) / ySpan) * (H - PAD_T - PAD_B);
  const path = ordered
    .map((r, i) => `${i === 0 ? "M" : "L"}${px(i).toFixed(1)},${py(Number(r.cotaValue)).toFixed(1)}`)
    .join(" ");
  const firstDate = ordered[0]?.businessDate;
  const lastDate = ordered[ordered.length - 1]?.businessDate;
  const midDate = ordered[Math.floor(ordered.length / 2)]?.businessDate;
  const ticksY = [yMin, yMin + ySpan / 2, yMax];

  return (
    <div className="panel panel-pad">
      <h2 className="h2">Evolução da cota oficial</h2>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", marginTop: 8 }} role="img" aria-label="Gráfico da cota oficial ao longo do tempo">
        {/* y-axis grid + labels */}
        {ticksY.map((t, i) => {
          const y = py(t);
          return (
            <g key={i}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="#e6e7f1" strokeDasharray="3,3" />
              <text x={PAD_L - 8} y={y + 3} fontSize="10" textAnchor="end" fill="#6e7191" fontFamily="monospace">
                {t.toFixed(2).replace(".", ",")}
              </text>
            </g>
          );
        })}
        {/* x-axis labels */}
        <text x={PAD_L} y={H - 8} fontSize="10" fill="#6e7191" fontFamily="monospace">{fmtDate(firstDate)}</text>
        {midDate && midDate !== firstDate && midDate !== lastDate && (
          <text x={W / 2} y={H - 8} fontSize="10" fill="#6e7191" textAnchor="middle" fontFamily="monospace">
            {fmtDate(midDate)}
          </text>
        )}
        <text x={W - PAD_R} y={H - 8} fontSize="10" fill="#6e7191" textAnchor="end" fontFamily="monospace">{fmtDate(lastDate)}</text>
        {/* line */}
        <path d={path} fill="none" stroke="#181650" strokeWidth="2" />
        {/* points */}
        {ordered.map((r, i) => (
          <circle key={i} cx={px(i)} cy={py(Number(r.cotaValue))} r="2.5" fill="#181650">
            <title>{`${fmtDate(r.businessDate)} · cota ${r.cotaValue}`}</title>
          </circle>
        ))}
      </svg>
      <div className="muted" style={{ fontSize: 11 }}>
        Valor da cota oficial ({ordered.length} fechamento(s) · {fmtDate(firstDate)} → {fmtDate(lastDate)}).
      </div>
    </div>
  );
}
