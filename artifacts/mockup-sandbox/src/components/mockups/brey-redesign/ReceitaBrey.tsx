import { useState } from "react";
import { Card, C, Head, Shell } from "../_shared/brey-redesign";

const monthlyRevenue = [
  { month: "Fev", value: "R$ 410,00", height: 30 },
  { month: "Mar", value: "R$ 480,00", height: 38 },
  { month: "Abr", value: "R$ 515,00", height: 44 },
  { month: "Mai", value: "R$ 460,00", height: 36 },
  { month: "Jun", value: "R$ 545,00", height: 50 },
  { month: "Jul", value: "R$ 570,00", height: 57 },
  { month: "Ago", value: "R$ 510,00", height: 46 },
];

const entries = [
  ["14 ago 2026", "Taxa de administração", "R$ 510,00", "Apurado"],
  ["31 jul 2026", "Taxa de administração", "R$ 570,00", "Apurado"],
  ["30 jun 2026", "Taxa de administração", "R$ 545,00", "Apurado"],
  ["29 mai 2026", "Taxa de administração", "R$ 460,00", "Apurado"],
];

export function ReceitaBrey() {
  const [period, setPeriod] = useState("2026");
  const [notice, setNotice] = useState("");

  const notify = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 2800);
  };

  return (
    <Shell active="Receita BREY">
      <style>{`
        .brey-revenue { color: ${C.ink}; }
        .brey-revenue button { transition: transform 160ms ease, background 160ms ease, border-color 160ms ease; }
        .brey-revenue button:hover { transform: translateY(-1px); }
        .brey-revenue .revenue-grid { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(270px, .65fr); gap: 12px; margin-top: 12px; }
        .brey-revenue .bar-chart { height: 215px; display: flex; align-items: end; gap: 13px; padding: 18px 14px 0; border-bottom: 1px solid ${C.border}; }
        .brey-revenue .bar-column { flex: 1; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: end; gap: 6px; }
        .brey-revenue .bar { width: 100%; max-width: 44px; border-radius: 6px 6px 0 0; background: #aaa4cf; }
        .brey-revenue .bar.current { background: ${C.brand}; }
        .brey-revenue .entry-row { display: grid; grid-template-columns: 118px 1fr 120px 78px; gap: 12px; align-items: center; padding: 12px 14px; border-top: 1px solid ${C.border}; font-size: 10px; }
        @media (max-width: 760px) {
          .brey-revenue .revenue-grid { grid-template-columns: 1fr; }
          .brey-revenue .entry-row { grid-template-columns: 1fr 1fr; gap: 6px; }
        }
      `}</style>
      <div className="brey-revenue">
        <Head title="Receita BREY">
          <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
            <button
              data-testid="button-back-dashboard-revenue"
              onClick={() => { window.location.href = "/__mockup/preview/brey-redesign/Dashboard"; }}
              style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 7, padding: "9px 12px", fontSize: 10, fontWeight: 800, cursor: "pointer" }}
            >
              ← Visão geral
            </button>
            <button
              data-testid="button-export-revenue-detail"
              onClick={() => notify("Detalhamento preparado para exportação")}
              style={{ border: 0, background: C.brand, color: "#fff", borderRadius: 7, padding: "9px 13px", fontSize: 10, fontWeight: 800, cursor: "pointer" }}
            >
              Exportar detalhamento
            </button>
          </div>
        </Head>

        {notice && (
          <div style={{ position: "fixed", right: 28, bottom: 24, zIndex: 3, background: C.navy, color: "#fff", borderRadius: 8, padding: "11px 14px", fontSize: 10, fontWeight: 800 }}>
            {notice}
          </div>
        )}

        <Card style={{ padding: 17, background: "#f3f1f8" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
            <div>
              <small style={{ color: C.mute, fontSize: 9, letterSpacing: ".12em", fontWeight: 900 }}>RECEITA OPERACIONAL</small>
              <h2 style={{ margin: "7px 0 4px", color: C.navy, fontSize: 21, letterSpacing: "-.04em" }}>Taxa de administração</h2>
              <p style={{ margin: 0, maxWidth: 480, color: C.mute, fontSize: 10, lineHeight: 1.45 }}>Detalhamento da receita de administração do fundo. O valor nesta maquete é ilustrativo e não representa uma integração financeira ativa.</p>
            </div>
            <select value={period} onChange={(event) => setPeriod(event.target.value)} style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.ink, borderRadius: 6, padding: "7px 8px", fontSize: 10, fontWeight: 800 }}>
              <option value="2026">Ano 2026</option>
              <option value="2025">Ano 2025</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 17 }}>
            <b style={{ color: C.brand, font: "800 28px 'DM Mono', monospace" }}>R$ 3.490,00</b>
            <span style={{ color: C.mute, fontSize: 10 }}>acumulado em {period}</span>
          </div>
        </Card>

        <div className="revenue-grid">
          <Card style={{ padding: "15px 17px 13px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
              <div>
                <h3 style={{ margin: 0, color: C.navy, fontSize: 14 }}>Evolução mensal</h3>
                <p style={{ margin: "4px 0 0", color: C.mute, fontSize: 10 }}>Taxa de administração apurada por mês.</p>
              </div>
              <span style={{ color: C.mute, fontSize: 9 }}>fev — ago 2026</span>
            </div>
            <div className="bar-chart">
              {monthlyRevenue.map((item) => (
                <div className="bar-column" key={item.month}>
                  <span style={{ color: C.mute, font: "9px 'DM Mono', monospace", whiteSpace: "nowrap" }}>{item.value}</span>
                  <div className={`bar${item.month === "Ago" ? " current" : ""}`} style={{ height: `${item.height}%` }} />
                  <small style={{ color: item.month === "Ago" ? C.brand : C.mute, fontSize: 9, fontWeight: item.month === "Ago" ? 900 : 500 }}>{item.month}</small>
                </div>
              ))}
            </div>
          </Card>

          <Card style={{ padding: 16 }}>
            <small style={{ color: C.mute, fontSize: 9, letterSpacing: ".1em", fontWeight: 900 }}>COMPOSIÇÃO DO PERÍODO</small>
            <h3 style={{ margin: "7px 0 13px", color: C.navy, fontSize: 15 }}>Uma única fonte de receita</h3>
            <div style={{ height: 8, background: "#ddd9ec", borderRadius: 99, overflow: "hidden" }}>
              <div style={{ width: "100%", height: "100%", background: C.brand }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 13 }}>
              <span style={{ color: C.mute, fontSize: 10 }}>Taxa de administração</span>
              <b style={{ color: C.ink, font: "800 11px 'DM Mono', monospace" }}>R$ 3.490,00</b>
            </div>
            <div style={{ marginTop: 18, paddingTop: 12, borderTop: `1px solid ${C.border}`, color: C.mute, fontSize: 10, lineHeight: 1.45 }}>
              Não há taxa de performance neste produto.
            </div>
          </Card>
        </div>

        <Card style={{ marginTop: 12, overflow: "hidden" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 15px 12px" }}>
            <div>
              <h3 style={{ margin: 0, color: C.navy, fontSize: 14 }}>Lançamentos recentes</h3>
              <p style={{ margin: "4px 0 0", color: C.mute, fontSize: 10 }}>Registro ilustrativo da receita de administração.</p>
            </div>
            <span style={{ color: C.mute, fontSize: 9 }}>4 lançamentos</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "118px 1fr 120px 78px", gap: 12, padding: "8px 14px", color: C.mute, fontSize: 9, fontWeight: 900, letterSpacing: ".08em" }}>
            <span>DATA</span><span>ORIGEM</span><span>VALOR</span><span>STATUS</span>
          </div>
          {entries.map(([date, source, value, status]) => (
            <div className="entry-row" key={date}>
              <span style={{ color: C.mute }}>{date}</span>
              <b style={{ color: C.ink }}>{source}</b>
              <b style={{ color: C.ink, font: "800 10px 'DM Mono', monospace" }}>{value}</b>
              <span style={{ color: C.green, fontWeight: 900 }}>{status}</span>
            </div>
          ))}
        </Card>
      </div>
    </Shell>
  );
}