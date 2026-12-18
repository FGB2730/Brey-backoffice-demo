import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, type CotaHistoryRow, type PendingOperations } from "@/lib/api";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

export default function Dashboard() {
  return (
    <RequireProduct>
      {(productId) => <Inner productId={productId} />}
    </RequireProduct>
  );
}

// ---------- display-only percentage helpers (no business logic) ----------
// These are pure formatting calculations on API-returned cota values.
function pct(a: number, b: number): string | null {
  if (!a || !b || b === 0) return null;
  const v = (a / b - 1) * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function annualized(acumFrac: number, businessDays: number): string | null {
  if (!acumFrac || businessDays <= 0) return null;
  const v = (Math.pow(1 + acumFrac, 252 / businessDays) - 1) * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtPct(v: string | null): string {
  return v ?? "—";
}

function pctColor(v: string | null): string {
  if (!v) return "var(--muted)";
  return v.startsWith("+") ? "var(--success, #1a9c4e)" : "var(--danger, #c0392b)";
}

// ---------- month names ----------
const MONTH_LABELS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

// ---------- inner component ----------
function Inner({ productId }: { productId: string }) {
  const [cota, setCota] = useState<CotaHistoryRow[]>([]);
  const [ops, setOps] = useState<PendingOperations | null>(null);
  const [daysClosedCount, setDaysClosedCount] = useState(0);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());

  useEffect(() => {
    api
      .get<{ items: CotaHistoryRow[] }>(`/cota-history?productId=${productId}`)
      .then((r) => setCota(r.items))
      .catch(() => setCota([]));

    api
      .get<{ items: Array<{ status: string }> }>(`/closings?productId=${productId}`)
      .then((r) => setDaysClosedCount(r.items.filter((c) => c.status === "closed").length))
      .catch(() => setDaysClosedCount(0));

    api
      .get<PendingOperations>(`/products/${productId}/pending-operations`)
      .then(setOps)
      .catch(() => setOps(null));
  }, [productId]);

  // cota is ordered DESC — cota[0] = latest, cota[last] = first ever
  const last = cota[0];
  const first = cota[cota.length - 1];

  // Find previous-month last cota: last entry whose month != current month
  const lastMonth = last?.businessDate?.slice(0, 7);
  const prevMonthLast = cota.find((c) => c.businessDate.slice(0, 7) !== lastMonth);

  const lastVal = last ? Number(last.cotaValue) : 0;
  const firstVal = first ? Number(first.cotaValue) : 0;
  const prevMonthVal = prevMonthLast ? Number(prevMonthLast.cotaValue) : 0;

  const acumFrac = firstVal > 0 ? (lastVal / firstVal - 1) : 0;
  const acumStr = firstVal > 0 ? pct(lastVal, firstVal) : null;
  const mensalStr = prevMonthVal > 0 ? pct(lastVal, prevMonthVal) : null;
  const anualizadaStr = firstVal > 0 ? annualized(acumFrac, daysClosedCount) : null;

  // Avg monthly: find how many distinct "year-month" are in the history
  const distinctMonths = new Set(cota.map((c) => c.businessDate.slice(0, 7))).size;
  const mediaMensalStr = distinctMonths > 0 && acumFrac !== 0
    ? pct(Math.pow(1 + acumFrac, 1 / distinctMonths) * firstVal, firstVal)
    : null;

  // Build year selector from available cota data
  const availableYears = Array.from(
    new Set(cota.map((c) => Number(c.businessDate.slice(0, 4))))
  ).sort((a, b) => b - a);
  const currentYear = new Date().getFullYear();
  if (availableYears.length === 0) availableYears.push(currentYear);

  // Build Jan-Dez grid for selected year
  // cota is sorted DESC; find the last closing of each month in selected year
  const cotaByYearMonth = new Map<string, CotaHistoryRow>();
  for (const row of cota) {
    if (row.businessDate.startsWith(String(selectedYear))) {
      const ym = row.businessDate.slice(0, 7);
      if (!cotaByYearMonth.has(ym)) {
        cotaByYearMonth.set(ym, row); // first match = latest that month (DESC order)
      }
    }
  }

  // Find first cota of the year for cumulative calculation anchor
  const prevYearLastCota = cota.find(
    (c) => Number(c.businessDate.slice(0, 4)) < selectedYear
  );
  const yearAnchorVal = prevYearLastCota
    ? Number(prevYearLastCota.cotaValue)
    : firstVal;

  const grid = MONTH_LABELS.map((label, i) => {
    const mm = String(i + 1).padStart(2, "0");
    const ym = `${selectedYear}-${mm}`;
    const row = cotaByYearMonth.get(ym);
    // Find previous month's closing for mensal %
    const prevMm = i === 0
      ? `${selectedYear - 1}-12`
      : `${selectedYear}-${String(i).padStart(2, "0")}`;
    const prevRow = i === 0
      ? prevYearLastCota
      : cotaByYearMonth.get(prevMm) ?? prevYearLastCota;

    const thisVal = row ? Number(row.cotaValue) : null;
    const prevVal = prevRow ? Number(prevRow.cotaValue) : null;

    const mensalPct = thisVal && prevVal ? pct(thisVal, prevVal) : null;
    const cumulPct = thisVal && yearAnchorVal ? pct(thisVal, yearAnchorVal) : null;

    const nowYm = new Date().toISOString().slice(0, 7);
    const isCurrent = ym === nowYm;

    return { label, ym, mensalPct, cumulPct, isCurrent };
  });

  const lastDate = last ? fmtDate(last.businessDate) : "—";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <h1 className="h1">Visão Geral</h1>
        <span className="muted" style={{ fontSize: 12 }}>
          última atualização: {lastDate}
        </span>
      </div>

      {/* Row 1 — Core KPIs */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
        <StatCard label="Última cota" value={fmtNumber(last?.cotaValue)} sub={lastDate} />
        <StatCard label="Cotas em circulação" value={fmtNumber(last?.unitsOutstandingAfterBatch)} sub={lastDate} />
        <StatCard label="NAV (pós-batch)" value={fmtMoney(last?.postBatchEconomicNav)} sub={lastDate} />
        <StatCard label="Dias fechados" value={String(daysClosedCount || "—")} sub={first ? `desde ${fmtDate(first.businessDate)}` : undefined} />
      </div>

      {/* Row 2 — Rentabilidade */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
        <StatCard label="Rentabilidade acumulada" value={fmtPct(acumStr)} valueColor={pctColor(acumStr)} sub="desde o início" />
        <StatCard label="Rentabilidade mensal" value={fmtPct(mensalStr)} valueColor={pctColor(mensalStr)} sub={prevMonthLast ? `em ${fmtDate(last?.businessDate).slice(3)}` : "mês atual"} />
        <StatCard label="Anualizada (252 d.u.)" value={fmtPct(anualizadaStr)} valueColor={pctColor(anualizadaStr)} sub="projeção" />
        <StatCard label="Média mensal" value={fmtPct(mediaMensalStr)} valueColor={pctColor(mediaMensalStr)} sub={`sobre ${distinctMonths} mês${distinctMonths !== 1 ? "es" : ""}`} />
      </div>

      {/* 12-month calendar grid */}
      <div className="panel">
        <div className="panel-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 8 }}>
          <h2 className="h2" style={{ margin: 0 }}>Desempenho por mês</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="muted" style={{ fontSize: 12 }}>Ano:</span>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              style={{
                fontSize: 13,
                padding: "2px 8px",
                border: "1px solid var(--border, #e2e2e2)",
                borderRadius: 4,
                background: "var(--bg, #fff)",
                color: "var(--fg, #1a1a2e)",
                cursor: "pointer",
              }}
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ padding: "0 16px 16px", display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8 }}>
          {grid.slice(0, 6).map((m) => (
            <MonthTile key={m.ym} {...m} />
          ))}
        </div>
        <div style={{ padding: "0 16px 16px", display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8 }}>
          {grid.slice(6).map((m) => (
            <MonthTile key={m.ym} {...m} />
          ))}
        </div>

        {/* legend */}
        <div style={{ padding: "0 16px 12px", display: "flex", gap: 16, fontSize: 11, color: "var(--muted-fg, #888)" }}>
          <span>Linha superior: mensal &nbsp;·&nbsp; Linha inferior: acumulada no ano</span>
        </div>
      </div>

      {/* Row 3 — Operations */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        {/* Aportes pendentes */}
        <div className="panel panel-pad">
          <div className="h2" style={{ marginBottom: 12 }}>Aportes pendentes</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <OpsRow label="Quantidade" value={ops ? String(ops.pendingInvestments.count) : "—"} />
            <OpsRow
              label="Valor total"
              value={ops ? fmtMoney(ops.pendingInvestments.totalBrl) : "—"}
              valueColor={ops && ops.pendingInvestments.count > 0 ? "var(--success, #1a9c4e)" : undefined}
            />
          </div>
        </div>

        {/* Resgates pendentes */}
        <div className="panel panel-pad">
          <div className="h2" style={{ marginBottom: 12 }}>Resgates pendentes</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <OpsRow label="Quantidade" value={ops ? String(ops.pendingRedemptions.count) : "—"} />
            <OpsRow
              label="Cotas solicitadas"
              value={ops ? fmtNumber(ops.pendingRedemptions.totalUnits) : "—"}
              valueColor={ops && ops.pendingRedemptions.count > 0 ? "var(--danger, #c0392b)" : undefined}
            />
          </div>
        </div>

        {/* Cotistas & Receita BREY */}
        <div className="panel panel-pad">
          <div className="h2" style={{ marginBottom: 12 }}>Cotistas & Receita BREY</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <OpsRow label="Cotistas ativos" value={ops ? String(ops.cotistasCount) : "—"} />
            <OpsRow label="Receita acumulada" value={ops ? fmtMoney(ops.feeSummary.totalProvisioned) : "—"} />
            <OpsRow label="A receber" value={ops ? fmtMoney(ops.feeSummary.payable) : "—"} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- sub-components ----------

function StatCard({
  label,
  value,
  sub,
  valueColor,
}: {
  label: string;
  value: string;
  sub?: string;
  valueColor?: string;
}) {
  return (
    <div className="panel panel-pad">
      <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 6 }}>
        {label}
      </div>
      <div
        className="mono"
        style={{ fontSize: 22, fontWeight: 700, color: valueColor ?? "var(--brand-strong, #1a1a2e)", lineHeight: 1.2 }}
      >
        {value}
      </div>
      {sub && (
        <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
          {sub}
        </div>
      )}
    </div>
  );
}

function MonthTile({
  label,
  mensalPct,
  cumulPct,
  isCurrent,
}: {
  label: string;
  ym: string;
  mensalPct: string | null;
  cumulPct: string | null;
  isCurrent: boolean;
}) {
  const hasData = mensalPct !== null;
  return (
    <div
      style={{
        borderRadius: 6,
        border: isCurrent
          ? "2px solid var(--brand-strong, #1a1a2e)"
          : "1px solid var(--border, #e2e2e2)",
        background: hasData
          ? (isCurrent ? "var(--brand-strong-10, #f0f0f6)" : "var(--panel-bg, #fff)")
          : "var(--muted-bg, #f8f8f8)",
        padding: "8px 6px",
        textAlign: "center",
        opacity: hasData ? 1 : 0.55,
        minHeight: 68,
      }}
    >
      <div
        className="muted"
        style={{ fontSize: 11, fontWeight: 600, marginBottom: 4, color: isCurrent ? "var(--brand-strong, #1a1a2e)" : undefined }}
      >
        {label}
      </div>
      {hasData ? (
        <>
          <div
            className="mono"
            style={{ fontSize: 13, fontWeight: 700, color: pctColor(mensalPct) }}
          >
            {mensalPct}
          </div>
          <div
            className="mono muted"
            style={{ fontSize: 10, marginTop: 2 }}
          >
            {cumulPct ?? "—"}
          </div>
        </>
      ) : (
        <div className="muted" style={{ fontSize: 14 }}>—</div>
      )}
    </div>
  );
}

function OpsRow({
  label,
  value,
  valueColor,
}: {
  label: string;
  value: string;
  valueColor?: string;
}) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
      <span className="muted" style={{ fontSize: 12 }}>{label}</span>
      <span
        className="mono"
        style={{ fontSize: 16, fontWeight: 700, color: valueColor ?? "var(--brand-strong, #1a1a2e)" }}
      >
        {value}
      </span>
    </div>
  );
}
