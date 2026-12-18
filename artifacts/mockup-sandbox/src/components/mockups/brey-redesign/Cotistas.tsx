import { useState } from "react";
import { Card, C, Head, Shell, td, th } from "../_shared/brey-redesign";

const people = [
  { name: "Camila Nogueira", cpf: "000.000.000-00", internalId: "demo-cotista-01", quotas: "24,5000", blocked: "6,0000", value: "R$ 25.480,00", event: "Sem pendências", eventColor: C.green },
  { name: "Bruno Vasconcelos", cpf: "000.000.000-00", internalId: "demo-cotista-02", quotas: "31,2000", blocked: "—", value: "R$ 32.448,00", event: "Sem pendências", eventColor: C.green },
  { name: "Larissa Teixeira", cpf: "000.000.000-00", internalId: "demo-cotista-03", quotas: "42,8000", blocked: "—", value: "R$ 44.512,00", event: "Sem pendências", eventColor: C.green },
  { name: "Henrique Prado", cpf: "000.000.000-00", internalId: "demo-cotista-04", quotas: "19,4000", blocked: "5,0000", value: "R$ 20.176,00", event: "Resgate em processamento", eventColor: C.amber },
];

function maskedCpf(cpf: string) {
  return `•••.${cpf.slice(4, 7)}.${cpf.slice(8, 11)}-••`;
}

export function Cotistas() {
  const [reveal, setReveal] = useState(false);
  const [opened, setOpened] = useState(false);

  return <Shell active="Cotistas">
    <Head title="Cotistas">
      <button data-testid="button-export-csv" style={{ background: C.paper, border: `1px solid ${C.border}`, borderRadius: 7, padding: "8px 12px", fontWeight: 700, color: C.ink, cursor: "pointer" }}>Exportar CSV</button>
    </Head>

    <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 15 }}>
      {[["Cotistas ativos", "8"], ["Patrimônio total", "R$ 218.340,91"], ["Cotas em circulação", "209,1423"], ["Cota vigente (14/08)", "1.043,617"]].map(([label, value]) =>
        <Card key={label} style={{ padding: 13 }}><small style={{ fontSize: 9, color: C.mute, fontWeight: 800, letterSpacing: ".08em" }}>{label.toUpperCase()}</small><b style={{ display: "block", marginTop: 6, fontFamily: "DM Mono", fontSize: 16 }}>{value}</b></Card>
      )}
    </div>

    <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
      <input data-testid="input-search-cotistas" placeholder="Buscar por nome ou CPF" style={{ width: 270, border: `1px solid ${C.border}`, borderRadius: 7, padding: "8px 11px", background: C.paper, fontSize: 11 }} />
      <button data-testid="button-toggle-cpf" onClick={() => setReveal(!reveal)} style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 7, padding: "8px 11px", cursor: "pointer", fontSize: 11, fontWeight: 800 }}>{reveal ? "Ocultar CPF" : "Revelar CPF"}</button>
    </div>

    <Card style={{ overflow: "hidden" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{["Cotista", "CPF", "Posição individual", "Bloqueadas", "Valor atual", "Eventos", ""].map((label) => <th key={label} style={th}>{label}</th>)}</tr></thead>
        <tbody>{people.map((person) => <tr key={person.name} data-testid={`row-cotista-${person.name}`} style={{ background: person.event === "Sem pendências" ? "transparent" : "#fff9eb" }}>
          <td style={{ ...td, fontWeight: 800 }}>
            <button
              data-testid={`button-name-cotista-${person.name}`}
              onClick={() => { window.location.href = "/__mockup/preview/brey-redesign/CotistaDetalhe"; }}
              style={{ border: 0, background: "transparent", padding: 0, color: C.brand, fontWeight: 900, cursor: "pointer", fontSize: 11 }}
            >
              {person.name}
            </button>
            {person.event !== "Sem pendências" && <small style={{ display: "block", color: C.amber, fontWeight: 700, marginTop: 3 }}>Acompanhamento necessário</small>}
          </td>
          <td style={{ ...td, fontFamily: "DM Mono", color: C.mute }}>{reveal ? person.cpf : maskedCpf(person.cpf)}</td>
          <td style={{ ...td, fontFamily: "DM Mono" }}>{person.quotas} cotas</td>
          <td style={{ ...td, fontFamily: "DM Mono", color: person.blocked === "—" ? C.mute : C.amber }}>{person.blocked}</td>
          <td style={{ ...td, fontFamily: "DM Mono", fontWeight: 700 }}>{person.value}</td>
          <td style={{ ...td, color: person.eventColor, fontWeight: 800 }}>{person.event === "Sem pendências" ? "✓ Sem pendências" : `! ${person.event}`}</td>
          <td style={td}>
            <button
              data-testid={`button-open-profile-${person.name}`}
              onClick={() => { window.location.href = "/__mockup/preview/brey-redesign/CotistaDetalhe"; }}
              style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 6, padding: "6px 9px", fontSize: 10, fontWeight: 900, cursor: "pointer", whiteSpace: "nowrap" }}
            >
              Abrir perfil
            </button>
          </td>
        </tr>)}</tbody>
      </table>
    </Card>

    <Card style={{ marginTop: 12, border: "1px solid #e8c879", overflow: "hidden" }}>
      <div style={{ padding: "12px 14px", background: "#fff7df", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div><b style={{ fontSize: 13, color: "#714911" }}>Evento pendente · Henrique Prado</b><small style={{ display: "block", fontSize: 10, color: C.mute, marginTop: 3 }}>O Parceiro de câmbio (FX Partner) enviou uma solicitação; o BREY acompanha o processamento do evento.</small></div>
        <span style={{ fontSize: 10, color: C.amber, fontWeight: 800 }}>ACOMPANHAR</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: ".75fr 1.25fr", gap: 0 }}>
        <div style={{ padding: 14, borderRight: `1px solid ${C.border}` }}>
          <b style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".06em" }}>Solicitação recebida</b>
          {[["Tipo", "Resgate", C.ink], ["Cotas solicitadas", "7,0000", C.amber], ["Recebido em", "18 ago · 14:08", C.ink], ["Status no BREY", "Em processamento", C.amber]].map(([label, value, color]) => <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: `1px solid ${C.border}`, fontSize: 11 }}><span style={{ color: C.mute }}>{label}</span><b style={{ fontFamily: label === "Recebido em" ? "Manrope" : "DM Mono", color }}>{value}</b></div>)}
        </div>
        <div>
          <div style={{ padding: "14px 14px 0" }}><b style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".06em" }}>Andamento do evento</b></div>
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
            <thead><tr>{["Etapa", "Responsável", "Status"].map((label) => <th key={label} style={th}>{label}</th>)}</tr></thead>
            <tbody>
              <tr><td style={td}>Solicitação recebida</td><td style={td}>FX Partner</td><td style={{ ...td, color: C.green, fontWeight: 800 }}>✓ Concluída</td></tr>
              <tr><td style={td}>Cotas bloqueadas</td><td style={td}>BREY</td><td style={{ ...td, color: C.green, fontWeight: 800 }}>✓ Concluída</td></tr>
              <tr><td style={td}>Cotização e pagamento</td><td style={td}>BREY</td><td style={{ ...td, color: C.amber, fontWeight: 800 }}>Em processamento</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div style={{ padding: 12, display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button data-testid="button-open-fx-partner-event" style={{ border: `1px solid ${C.border}`, background: C.paper, color: C.brand, borderRadius: 6, padding: "7px 10px", cursor: "pointer", fontSize: 11, fontWeight: 800 }}>Abrir evento FX Partner</button>
        <button data-testid="button-open-redemption" onClick={() => setOpened(true)} style={{ border: 0, background: C.brand, color: "#fff", borderRadius: 6, padding: "7px 10px", cursor: "pointer", fontSize: 11, fontWeight: 800 }}>{opened ? "Resgate aberto" : "Abrir resgate"}</button>
      </div>
    </Card>
  </Shell>;
}