import { useState } from "react";
import { Card, C, Head, Shell } from "../_shared/brey-redesign";

const monthlyNav = [
  { month: "Jan", value: "—", change: "—", y: 103 },
  { month: "Fev", value: "1.012,440", change: "+0,82%", y: 103 },
  { month: "Mar", value: "1.023,080", change: "+1,05%", y: 88 },
  { month: "Abr", value: "1.030,960", change: "+0,77%", y: 77 },
  { month: "Mai", value: "1.027,770", change: "−0,31%", y: 82 },
  { month: "Jun", value: "1.034,250", change: "+0,63%", y: 66 },
  { month: "Jul", value: "1.056,900", change: "+1,27%", y: 39 },
  { month: "Ago", value: "1.043,617", change: "+0,09%", y: 55 },
  { month: "Set", value: "—", change: "—", y: 55 },
  { month: "Out", value: "—", change: "—", y: 55 },
  { month: "Nov", value: "—", change: "—", y: 55 },
  { month: "Dez", value: "—", change: "—", y: 55 },
];

const queue = [
  { id: "close", eyebrow: "FECHAMENTO", title: "Fechamento de hoje não executado", detail: "Pré-requisito pendente bloqueia a simulação da cota oficial.", tag: "Bloqueia o fechamento", tone: "violet" },
  { id: "contribution", eyebrow: "MOVIMENTO", title: "2 aportes aguardam cotização", detail: "R$ 15.000,00 com data de cotização em 18/08.", tag: "Revisar lote", tone: "amber" },
  { id: "redemption", eyebrow: "LIQUIDEZ", title: "Resgate de Camila Nogueira em processamento", detail: "6,0000 cotas · pagamento previsto para 20/08.", tag: "Acompanhar", tone: "red" },
];

const buttonStyle = {
  border: `1px solid ${C.border}`,
  background: C.paper,
  color: C.brand,
  borderRadius: 6,
  padding: "7px 10px",
  fontSize: 10,
  fontWeight: 800,
  cursor: "pointer",
};

export function Dashboard() {
  const [handled, setHandled] = useState<string[]>([]);

  const handleQueueAction = (id: string) => {
    setHandled((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  };

  return (
    <Shell active="Visão geral">
      <style>{`
        .brey-dashboard { color: ${C.ink}; }
        .brey-dashboard button { transition: transform 160ms ease, background 160ms ease, border-color 160ms ease; }
        .brey-dashboard button:hover { transform: translateY(-1px); }
        .brey-dashboard .dashboard-top { display:grid; grid-template-columns: 1.12fr .88fr; gap:12px; margin-top:14px; }
        .brey-dashboard .dashboard-middle { display:grid; grid-template-columns: minmax(0, 1.5fr) minmax(245px, .72fr); gap:12px; margin-top:12px; }
        .brey-dashboard .dashboard-lower { display:grid; grid-template-columns: minmax(0, 1.36fr) minmax(225px, .64fr); gap:12px; margin-top:12px; align-items:stretch; }
        .brey-dashboard .queue-row { display:grid; grid-template-columns: 78px 1fr auto; gap:14px; align-items:center; padding:13px 14px; border-top:1px solid ${C.border}; }
        .brey-dashboard .metric-grid { display:grid; grid-template-columns: repeat(3, 1fr); gap:8px; }
        .brey-dashboard .nav-chart { height:155px; position:relative; margin:15px 0 4px; }
        .brey-dashboard .chart-label { position:absolute; font: 9px "DM Mono", monospace; color:${C.mute}; }
        .brey-dashboard .monthly-grid { display:grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap:7px; margin-top:14px; }
        .brey-dashboard .monthly-cell { display:block; padding:7px 8px; background:#f5f4ee; border-radius:6px; }
        .brey-dashboard .monthly-cell.is-empty { background:#f8f7f3; }
        @media (max-width: 760px) {
          .brey-dashboard .dashboard-top, .brey-dashboard .dashboard-middle, .brey-dashboard .dashboard-lower { grid-template-columns: 1fr; }
          .brey-dashboard .metric-grid { grid-template-columns: 1fr 1fr; }
          .brey-dashboard .queue-row { grid-template-columns: 1fr; gap:6px; }
          .brey-dashboard .monthly-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        }
        @media (max-width: 460px) {
          .brey-dashboard .monthly-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
      `}</style>
      <div className="brey-dashboard">
        <Head title="Visão geral">
          <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
            <span style={{ color: C.mute, fontSize: 10 }}>Atualizado às 09:42</span>
            <button
              data-testid="button-close-quota"
              onClick={() => { window.location.href = "/__mockup/preview/brey-redesign/Fechamento"; }}
              style={{ background: C.brand, color: "#fff", border: 0, borderRadius: 7, padding: "10px 15px", fontWeight: 800, cursor: "pointer" }}
            >
              Fechar cota de hoje →
            </button>
          </div>
        </Head>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 13px", background: "#edeefa", borderLeft: `3px solid ${C.brand}`, borderRadius: 6 }}>
          <div>
            <b style={{ fontSize: 12 }}>Fechamento de hoje ainda não executado</b>
            <span style={{ display: "block", color: C.mute, fontSize: 10, marginTop: 3 }}>O estado oficial permanece em 14/08 até a cota ser simulada e confirmada.</span>
          </div>
          <span style={{ whiteSpace: "nowrap", fontSize: 9, letterSpacing: ".08em", color: C.brand, fontWeight: 900 }}>ATENÇÃO OPERACIONAL</span>
        </div>

        <div className="dashboard-top">
          <Card style={{ padding: 17, background: "#fdfcf8" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
              <div>
                <small style={{ fontSize: 9, letterSpacing: ".12em", color: C.mute, fontWeight: 900 }}>FECHAMENTO DO DIA · 18 AGO 2026</small>
                <h2 style={{ margin: "7px 0 5px", fontSize: 19, letterSpacing: "-.03em" }}>Pronto para sua revisão</h2>
                <p style={{ margin: 0, color: C.mute, fontSize: 11, lineHeight: 1.45, maxWidth: 390 }}>Há um lote de movimentos aguardando conferência. Resolva o item inválido para liberar a simulação da cota oficial.</p>
              </div>
              <div style={{ background: "#fff8e8", color: C.amber, border: "1px solid #efd99f", borderRadius: 20, padding: "5px 8px", fontSize: 9, fontWeight: 900, whiteSpace: "nowrap" }}>1 pendência</div>
            </div>
            <div className="metric-grid" style={{ marginTop: 17 }}>
              <div style={{ padding: "10px 11px", background: "#f5f4ee", borderRadius: 7 }}>
                <small style={{ color: C.mute, fontSize: 9 }}>APORTES A COTIZAR</small>
                <b style={{ display: "block", marginTop: 5, color: C.green, font: "800 13px 'DM Mono', monospace" }}>+ R$ 15.000,00</b>
                <span style={{ display: "block", color: C.mute, fontSize: 9, marginTop: 3 }}>2 movimentos</span>
              </div>
              <div style={{ padding: "10px 11px", background: "#f5f4ee", borderRadius: 7 }}>
                <small style={{ color: C.mute, fontSize: 9 }}>RESGATES A COTIZAR</small>
                <b style={{ display: "block", marginTop: 5, color: C.red, font: "800 13px 'DM Mono', monospace" }}>− 13,0135</b>
                <span style={{ display: "block", color: C.mute, fontSize: 9, marginTop: 3 }}>1 movimento</span>
              </div>
              <div style={{ padding: "10px 11px", background: "#f5f4ee", borderRadius: 7 }}>
                <small style={{ color: C.mute, fontSize: 9 }}>PRÓXIMO PASSO</small>
                <b style={{ display: "block", marginTop: 5, color: C.brand, fontSize: 12 }}>Conferir</b>
                <span style={{ display: "block", color: C.mute, fontSize: 9, marginTop: 3 }}>pré-requisitos</span>
              </div>
            </div>
          </Card>

          <Card style={{ padding: 17 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <small style={{ fontSize: 9, letterSpacing: ".12em", color: C.mute, fontWeight: 900 }}>O FUNDO AGORA</small>
                <h2 style={{ margin: "7px 0 4px", fontSize: 19, letterSpacing: "-.03em" }}>Posição oficial BREY</h2>
              </div>
              <span style={{ fontSize: 9, color: C.green, background: "#edf8f1", padding: "5px 7px", borderRadius: 5, fontWeight: 900 }}>OFICIAL</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px 20px", marginTop: 13 }}>
              <div><small style={{ color: C.mute, fontSize: 9 }}>PATRIMÔNIO (NAV)</small><b style={{ display: "block", font: "800 16px 'DM Mono', monospace", marginTop: 4 }}>R$ 218.340,91</b></div>
              <div><small style={{ color: C.mute, fontSize: 9 }}>COTA VIGENTE</small><b style={{ display: "block", font: "800 16px 'DM Mono', monospace", marginTop: 4 }}>1.043,617</b></div>
              <div><small style={{ color: C.mute, fontSize: 9 }}>COTAS EM CIRCULAÇÃO</small><b style={{ display: "block", font: "800 13px 'DM Mono', monospace", marginTop: 4 }}>209,1423</b></div>
              <div><small style={{ color: C.mute, fontSize: 9 }}>REFERÊNCIA</small><b style={{ display: "block", fontSize: 11, marginTop: 5 }}>14 ago 2026</b></div>
            </div>
          </Card>
        </div>

        <div className="dashboard-middle">
          <Card style={{ padding: "15px 17px 12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <b style={{ fontSize: 13 }}>Cota oficial · tendência</b>
                <p style={{ margin: "4px 0 0", fontSize: 10, color: C.mute }}>Evolução mensal desde o início do fundo · fevereiro de 2026</p>
              </div>
              <div style={{ textAlign: "right" }}><b style={{ color: C.green, font: "800 12px 'DM Mono', monospace" }}>+3,08%</b><small style={{ display: "block", color: C.mute, fontSize: 9, marginTop: 2 }}>desde fev</small></div>
            </div>
            <div className="nav-chart">
              <span className="chart-label" style={{ top: 0, left: 0 }}>1.060</span>
              <span className="chart-label" style={{ top: 50, left: 0 }}>1.030</span>
              <span className="chart-label" style={{ top: 102, left: 0 }}>1.000</span>
              <svg viewBox="0 0 660 135" preserveAspectRatio="none" style={{ width: "calc(100% - 38px)", height: 135, marginLeft: 34, overflow: "visible" }} aria-label="Tendência da cota oficial">
                {[8, 60, 112].map((y) => <line key={y} x1="0" y1={y} x2="660" y2={y} stroke={C.border} strokeDasharray="3 5" />)}
                <path d="M55 103 L110 88 L165 77 L220 82 L275 66 L330 39 L385 55" fill="none" stroke={C.brand} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                {monthlyNav.slice(1, 8).map((point, index) => <circle key={point.month} cx={(index + 1) * 55} cy={point.y} r={point.month === "Ago" ? 4 : 2.5} fill={point.month === "Ago" ? C.amber : C.brand} stroke="#fdfcf8" strokeWidth="2" />)}
              </svg>
              <div style={{ position: "absolute", left: 34, right: 0, bottom: 0, display: "flex", justifyContent: "space-between" }}>
                {monthlyNav.map((point) => <span key={point.month} style={{ fontSize: 9, color: point.month === "Ago" ? C.brand : C.mute, fontWeight: point.month === "Ago" ? 900 : 500 }}>{point.month}</span>)}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 7, paddingLeft: 34, fontSize: 9, color: C.mute }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: C.brand, display: "inline-block" }} />
              Cota oficial · referência de fechamento
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 18, padding: "12px 0 0 34px", borderTop: `1px solid ${C.border}` }}>
              <div><small style={{ display: "block", color: C.mute, fontSize: 9 }}>MENOR COTA</small><b style={{ display: "block", marginTop: 4, font: "800 11px 'DM Mono', monospace" }}>1.012,440</b></div>
              <div><small style={{ display: "block", color: C.mute, fontSize: 9 }}>MAIOR COTA</small><b style={{ display: "block", marginTop: 4, font: "800 11px 'DM Mono', monospace" }}>1.056,900</b></div>
              <div><small style={{ display: "block", color: C.mute, fontSize: 9 }}>ÚLTIMA OFICIAL</small><b style={{ display: "block", marginTop: 4, font: "800 11px 'DM Mono', monospace", color: C.brand }}>1.043,617</b></div>
            </div>
          </Card>

          <Card style={{ padding: "15px 15px 14px", background: "#f5f3f8" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
              <div>
                <small style={{ fontSize: 9, letterSpacing: ".12em", color: C.mute, fontWeight: 900 }}>RENTABILIDADE MENSAL</small>
                <h2 style={{ margin: "7px 0 3px", fontSize: 17, letterSpacing: "-.03em" }}>Leitura por mês</h2>
              </div>
              <span style={{ fontSize: 9, color: C.brand, background: "#e9e6f6", padding: "4px 6px", borderRadius: 4, fontWeight: 900 }}>2026</span>
            </div>
            <p style={{ margin: "5px 0 0", color: C.mute, fontSize: 10, lineHeight: 1.4 }}>Variação da cota oficial no fechamento de cada mês.</p>
            <div className="monthly-grid" aria-label="Rentabilidade mensal da cota oficial">
              {monthlyNav.map((point) => {
                const isEmpty = point.change === "—";
                return (
                  <div className={`monthly-cell${isEmpty ? " is-empty" : ""}`} key={point.month}>
                    <div>
                      <b style={{ display: "block", fontSize: 10 }}>{point.month}</b>
                      <small style={{ display: "block", color: C.mute, font: "9px 'DM Mono', monospace", marginTop: 3 }}>{point.value}</small>
                    </div>
                    <b style={{ display: "block", marginTop: 4, font: "800 10px 'DM Mono', monospace", color: isEmpty ? C.mute : point.change.startsWith("−") ? C.red : C.green }}>{point.change}</b>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        <div className="dashboard-lower">
          <Card style={{ overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "14px 15px 12px" }}>
              <div><b style={{ fontSize: 13 }}>O que precisa da sua atenção</b><span style={{ marginLeft: 9, color: C.mute, fontSize: 10 }}>3 itens operacionais</span></div>
              <button data-testid="button-view-all-pendencies" onClick={() => setHandled([])} style={{ ...buttonStyle, padding: "6px 9px" }}>Ver todas</button>
            </div>
            {queue.map((item) => {
              const isHandled = handled.includes(item.id);
              const tone = item.tone === "amber" ? C.amber : item.tone === "red" ? C.red : C.brand;
              return (
                <div className="queue-row" key={item.id} data-testid={`row-pendency-${item.id}`} style={{ opacity: isHandled ? .58 : 1 }}>
                  <div style={{ fontSize: 9, letterSpacing: ".08em", color: tone, fontWeight: 900 }}>{item.eyebrow}</div>
                  <div><b style={{ display: "block", fontSize: 11 }}>{item.title}</b><span style={{ display: "block", color: C.mute, fontSize: 10, marginTop: 3 }}>{item.detail}</span></div>
                  <button data-testid={`button-action-${item.id}`} onClick={() => handleQueueAction(item.id)} style={{ ...buttonStyle, color: tone, borderColor: isHandled ? C.border : tone }}>{isHandled ? "Marcar pendente" : item.tag} →</button>
                </div>
              );
            })}
          </Card>

          <Card style={{ padding: "14px 16px", background: "#f3f1f8", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
            <div>
               <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div><small style={{ fontSize: 9, letterSpacing: ".12em", color: C.mute, fontWeight: 900 }}>LEITURA DE RECEITA</small><h2 style={{ margin: "7px 0 3px", fontSize: 18, letterSpacing: "-.03em" }}>Receita BREY</h2></div>
                 <button
                   data-testid="button-open-revenue-detail"
                   onClick={() => { window.location.href = "/__mockup/preview/brey-redesign/ReceitaBrey"; }}
                   style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 5, padding: "5px 7px", fontSize: 9, fontWeight: 900, cursor: "pointer", whiteSpace: "nowrap" }}
                 >
                   Ver detalhamento →
                 </button>
              </div>
              <p style={{ color: C.mute, fontSize: 10, lineHeight: 1.4, margin: "5px 0 16px" }}>Valor ilustrativo da taxa de administração acumulada em agosto.</p>
             </div>
             <div style={{ textAlign: "center" }}>
               <b style={{ display: "block", font: "800 20px 'DM Mono', monospace", color: C.brand }}>R$ 3.490,00</b>
               <span style={{ display: "block", fontSize: 9, color: C.mute, marginTop: 5 }}>taxa de administração · ilustrativo</span>
            </div>
          </Card>
        </div>
      </div>
    </Shell>
  );
}