import { useState } from "react";
import { Card, C, Head, Shell, td, th } from "../_shared/brey-redesign";

type Movement = {
  date: string;
  type: "Aporte" | "Resgate";
  detail: string;
  amount: string;
  status: string;
  statusColor: string;
};

type FxPartnerEvent = {
  date: string;
  type: "Aporte" | "Resgate";
  detail: string;
  value: string;
  status: string;
  statusColor: string;
  action: string;
};

const movements: Movement[] = [
  { date: "12 ago 2026", type: "Aporte", detail: "Solicitação recebida", amount: "R$ 8.500,00", status: "Cotizado", statusColor: C.green },
  { date: "18 jul 2026", type: "Resgate", detail: "4,0000 cotas", amount: "R$ 4.169,22", status: "Pago", statusColor: C.green },
  { date: "03 jun 2026", type: "Aporte", detail: "Solicitação recebida", amount: "R$ 5.000,00", status: "Cotizado", statusColor: C.green },
  { date: "12 fev 2026", type: "Aporte", detail: "Posição inicial", amount: "R$ 16.200,00", status: "Registrado", statusColor: C.brand },
];

const fxPartnerEvents: FxPartnerEvent[] = [
  { date: "12 ago 2026 · 09:42", type: "Aporte", detail: "Valor financeiro solicitado", value: "R$ 8.500,00", status: "Cotizado", statusColor: C.green, action: "Ver movimentação" },
  { date: "18 jul 2026 · 14:08", type: "Resgate", detail: "Cotas solicitadas", value: "4,0000 cotas", status: "Pago", statusColor: C.green, action: "Ver pagamento" },
  { date: "03 jun 2026 · 10:15", type: "Aporte", detail: "Valor financeiro solicitado", value: "R$ 5.000,00", status: "Cotizado", statusColor: C.green, action: "Ver movimentação" },
];

const evolution = [
  { month: "Fev", value: "21,7k", height: 39 },
  { month: "Mar", value: "22,0k", height: 46 },
  { month: "Abr", value: "22,2k", height: 52 },
  { month: "Mai", value: "22,1k", height: 49 },
  { month: "Jun", value: "27,6k", height: 67 },
  { month: "Jul", value: "23,8k", height: 57 },
  { month: "Ago", value: "27,1k", height: 80 },
];

export function CotistaDetalhe() {
  const [revealCpf, setRevealCpf] = useState(false);
  const [showTechnical, setShowTechnical] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);

  const cpf = revealCpf ? "000.000.000-00" : "•••.000.•••-••";

  const notify = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  };

  const copyInternalId = () => {
    void navigator.clipboard?.writeText("usr_8f2c1d9a");
    notify("ID interno copiado");
  };

  return (
    <Shell active="Cotistas">
      <Head title="Perfil do cotista">
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            data-testid="button-back-cotistas"
            onClick={() => notify("Retorno para a lista de cotistas")}
            style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 7, padding: "9px 12px", fontSize: 11, fontWeight: 800, cursor: "pointer" }}
          >
            ← Voltar para Cotistas
          </button>
          <button
            data-testid="button-export-statement"
            onClick={() => notify("Extrato preparado para exportação")}
            style={{ border: 0, background: C.brand, color: "#fff", borderRadius: 7, padding: "9px 13px", fontSize: 11, fontWeight: 800, cursor: "pointer" }}
          >
            Exportar extrato
          </button>
        </div>
      </Head>

      <div
        data-testid="cotista-breadcrumb"
        style={{ display: "flex", alignItems: "center", gap: 7, margin: "-7px 0 12px", color: C.mute, fontSize: 10 }}
      >
        <span>Cotistas</span>
        <span style={{ color: C.border }}>/</span>
        <b style={{ color: C.ink }}>Camila Nogueira</b>
        <span style={{ marginLeft: 4, color: C.mute }}>perfil completo</span>
      </div>

      {notice && (
        <div
          data-testid="toast-cotista-detail"
          style={{ position: "fixed", right: 28, bottom: 24, zIndex: 4, background: C.navy, color: "#fff", borderRadius: 8, padding: "11px 14px", fontSize: 11, fontWeight: 800, boxShadow: "0 8px 24px #20204425" }}
        >
          {notice}
        </div>
      )}

      <Card style={{ padding: "15px 17px", marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, background: "#dcefe7", color: C.teal, display: "grid", placeItems: "center", fontWeight: 900, fontSize: 15 }}>EL</div>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2 style={{ margin: 0, color: C.navy, fontSize: 18, letterSpacing: "-.045em" }}>Camila Nogueira</h2>
              <span style={{ background: "#dff2e9", color: C.green, borderRadius: 99, padding: "4px 8px", fontSize: 9, fontWeight: 900, letterSpacing: ".06em" }}>ATIVO</span>
            </div>
            <div style={{ marginTop: 5, display: "flex", gap: 18, color: C.mute, fontSize: 10 }}>
              <span>CPF <b style={{ color: C.ink, fontFamily: "DM Mono" }}>{cpf}</b></span>
              <button data-testid="button-reveal-cpf-detail" onClick={() => setRevealCpf(!revealCpf)} style={{ border: 0, padding: 0, background: "transparent", color: C.brand, fontSize: 10, fontWeight: 800, cursor: "pointer" }}>{revealCpf ? "Ocultar" : "Revelar"}</button>
              <span>Entrada <b style={{ color: C.ink }}>12 fev 2026</b></span>
            </div>
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <small style={{ color: C.mute, fontSize: 9, letterSpacing: ".08em", fontWeight: 800 }}>PRODUTO</small>
          <b style={{ display: "block", color: C.navy, fontSize: 12, marginTop: 4 }}>BREY Dinâmico FIC FIM</b>
          <span style={{ color: C.mute, fontSize: 10 }}>Última posição · 14 ago 2026</span>
        </div>
      </Card>

      <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, .8fr)", gap: 12, marginBottom: 12 }}>
        <Card style={{ padding: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
            <div>
              <small style={{ color: C.mute, fontSize: 9, letterSpacing: ".1em", fontWeight: 900 }}>POSIÇÃO ATUAL · BREY</small>
              <div style={{ marginTop: 7, color: C.navy, fontFamily: "DM Mono", fontSize: 25, fontWeight: 900, letterSpacing: "-.06em" }}>R$ 27.143,98</div>
              <div style={{ marginTop: 3, color: C.mute, fontSize: 10 }}>Cota oficial de 14 ago 2026 · R$ 1.043,617</div>
            </div>
            <span style={{ background: "#edf4f0", color: C.green, borderRadius: 6, padding: "5px 7px", fontSize: 9, fontWeight: 900 }}>POSIÇÃO OFICIAL</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 17 }}>
            {[
              ["Cotas totais", "26,0270", C.ink],
              ["Cotas bloqueadas", "13,0135", C.amber],
              ["Cotas disponíveis", "13,0135", C.green],
            ].map(([label, value, color]) => (
              <div key={label} style={{ background: "#faf9f5", borderRadius: 7, padding: "10px 11px" }}>
                <small style={{ display: "block", color: C.mute, fontSize: 9 }}>{label}</small>
                <b style={{ display: "block", marginTop: 5, color: color as string, fontFamily: "DM Mono", fontSize: 14 }}>{value}</b>
              </div>
            ))}
          </div>
        </Card>

        <Card style={{ padding: 16, background: "#f0eef8", borderColor: "#ddd8f0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
            <div>
              <small style={{ color: C.brand, fontSize: 9, letterSpacing: ".1em", fontWeight: 900 }}>RENTABILIDADE</small>
              <h3 style={{ margin: "7px 0 0", color: C.navy, fontSize: 15, letterSpacing: "-.03em" }}>Leitura conceitual</h3>
            </div>
            <span style={{ background: "#fffdf5", color: C.amber, border: "1px solid #e8d8a8", borderRadius: 5, padding: "4px 6px", fontSize: 8, fontWeight: 900 }}>ESTIMATIVA</span>
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 7, marginTop: 13 }}>
            <b style={{ color: C.green, fontFamily: "DM Mono", fontSize: 21 }}>+5,84%</b>
            <span style={{ color: C.mute, fontSize: 10 }}>variação da cota desde a entrada</span>
          </div>
          <div style={{ marginTop: 13, paddingTop: 10, borderTop: "1px solid #dcd8ea", color: C.mute, fontSize: 10, lineHeight: 1.45 }}>
            Este indicador acompanha a variação da cota. A rentabilidade individual líquida ainda não é calculada porque o principal remanescente não está disponível neste fluxo.
          </div>
        </Card>
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, .8fr)", gap: 12, marginBottom: 12 }}>
        <Card style={{ padding: 15 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
            <div>
              <h3 style={{ margin: 0, color: C.navy, fontSize: 14 }}>Evolução da posição</h3>
              <p style={{ margin: "4px 0 0", color: C.mute, fontSize: 10 }}>Valor atual estimado por mês, usando a posição registrada pelo BREY.</p>
            </div>
            <span style={{ color: C.mute, fontSize: 9 }}>fev — ago 2026</span>
          </div>
          <div style={{ height: 112, display: "flex", alignItems: "end", gap: 13, padding: "14px 12px 0", borderBottom: `1px solid ${C.border}`, marginTop: 8 }}>
            {evolution.map((item) => (
              <div key={item.month} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "end", alignItems: "center", gap: 5 }}>
                <span style={{ fontFamily: "DM Mono", color: item.month === "Ago" ? C.brand : C.mute, fontSize: 9 }}>{item.value}</span>
                <div style={{ width: "100%", maxWidth: 38, height: `${item.height}%`, borderRadius: "5px 5px 0 0", background: item.month === "Ago" ? C.brand : "#b9b4d6" }} />
                <small style={{ color: C.mute, fontSize: 9 }}>{item.month}</small>
              </div>
            ))}
          </div>
        </Card>

        <Card style={{ padding: 15 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ margin: 0, color: C.navy, fontSize: 14 }}>Histórico financeiro</h3>
            <span style={{ color: C.mute, fontSize: 9 }}>dado ilustrativo</span>
          </div>
          <div style={{ marginTop: 13, display: "grid", gap: 9 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
              <span style={{ color: C.mute }}>Total aportado histórico</span><b style={{ color: C.ink, fontFamily: "DM Mono" }}>R$ 29.700,00</b>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
              <span style={{ color: C.mute }}>Resgates pagos</span><b style={{ color: C.ink, fontFamily: "DM Mono" }}>R$ 4.169,22</b>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, paddingTop: 9, borderTop: `1px solid ${C.border}` }}>
              <span style={{ color: C.mute }}>Principal remanescente</span><b style={{ color: C.amber, fontSize: 10 }}>Ainda não calculado</b>
            </div>
          </div>
          <div style={{ marginTop: 13, background: "#fff9eb", borderLeft: `3px solid ${C.amber}`, padding: "8px 10px", color: "#77551e", fontSize: 9, lineHeight: 1.4 }}>
            O total aportado é histórico e não representa o principal atual. A separação entre principal e resultado ainda não está implementada.
          </div>
        </Card>
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, .8fr)", gap: 12 }}>
        <Card style={{ overflow: "hidden" }}>
          <div style={{ padding: "13px 15px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <h3 style={{ margin: 0, color: C.navy, fontSize: 14 }}>Movimentações</h3>
              <p style={{ margin: "4px 0 0", color: C.mute, fontSize: 10 }}>Aportes e resgates que formam a posição no BREY.</p>
            </div>
            <button data-testid="button-filter-movements" onClick={() => notify("Mostrando todas as movimentações")} style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 6, padding: "6px 9px", fontSize: 9, fontWeight: 800, cursor: "pointer" }}>Todos</button>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["Data", "Movimento", "Valor", "Status"].map((label) => <th key={label} style={th}>{label}</th>)}</tr></thead>
            <tbody>
              {movements.map((movement) => (
                <tr key={`${movement.date}-${movement.type}`}>
                  <td style={{ ...td, color: C.mute, whiteSpace: "nowrap" }}>{movement.date}</td>
                  <td style={td}><b style={{ display: "block", color: C.ink }}>{movement.type}</b><small style={{ color: C.mute, fontSize: 9 }}>{movement.detail}</small></td>
                  <td style={{ ...td, fontFamily: "DM Mono", fontWeight: 800, whiteSpace: "nowrap" }}>{movement.amount}</td>
                  <td style={{ ...td, color: movement.statusColor, fontWeight: 900, whiteSpace: "nowrap" }}>{movement.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card style={{ overflow: "hidden", borderColor: "#e8d8a8" }}>
          <div style={{ padding: "13px 15px", background: "#fff9eb", borderBottom: "1px solid #eee1bc", display: "flex", justifyContent: "space-between", alignItems: "start" }}>
            <div>
              <h3 style={{ margin: 0, color: "#714911", fontSize: 14 }}>Eventos FX Partner</h3>
              <p style={{ margin: "4px 0 0", color: C.mute, fontSize: 10 }}>Solicitações recebidas e seu andamento operacional.</p>
            </div>
            <span style={{ color: C.amber, fontSize: 8, fontWeight: 900, letterSpacing: ".06em" }}>EVENTOS, NÃO POSIÇÃO</span>
          </div>
          <div style={{ padding: "3px 0" }}>
            {fxPartnerEvents.map((event) => (
              <div key={`${event.date}-${event.type}`} style={{ padding: "10px 15px", borderBottom: `1px solid ${C.border}`, background: selectedEvent === event.date ? "#faf9f5" : "transparent" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <b style={{ color: C.ink, fontSize: 10 }}>{event.type}</b>
                    <div style={{ marginTop: 3, color: C.mute, fontSize: 9 }}>{event.date}</div>
                  </div>
                  <b style={{ color: C.ink, fontFamily: "DM Mono", fontSize: 11, whiteSpace: "nowrap" }}>{event.value}</b>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 7 }}>
                  <span style={{ color: C.mute, fontSize: 9 }}>{event.detail} · <b style={{ color: event.statusColor }}>{event.status}</b></span>
                  <button data-testid={`button-fx-partner-event-${event.date}`} onClick={() => { setSelectedEvent(event.date); notify(event.action); }} style={{ border: 0, background: "transparent", color: C.brand, padding: 0, fontSize: 9, fontWeight: 900, cursor: "pointer" }}>Abrir</button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </section>

      <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
        <button data-testid="button-toggle-technical-details" onClick={() => setShowTechnical(!showTechnical)} style={{ border: 0, background: "transparent", color: C.mute, fontSize: 9, fontWeight: 800, cursor: "pointer" }}>
          {showTechnical ? "Ocultar dados técnicos" : "Mostrar dados técnicos"}
        </button>
      </div>
      {showTechnical && (
        <Card style={{ marginTop: 7, padding: 12, background: "#f8f6f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ color: C.mute, fontSize: 9 }}>
            <span>ID interno </span><b style={{ color: C.ink, fontFamily: "DM Mono" }}>usr_8f2c1d9a</b>
            <span style={{ marginLeft: 18 }}>Produto </span><b style={{ color: C.ink, fontFamily: "DM Mono" }}>BREY-DFICFIM</b>
          </div>
          <button data-testid="button-copy-internal-id-detail" onClick={copyInternalId} style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 6, padding: "6px 9px", fontSize: 9, fontWeight: 800, cursor: "pointer" }}>Copiar ID interno</button>
        </Card>
      )}
    </Shell>
  );
}