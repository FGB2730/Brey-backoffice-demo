import { useState } from "react";
import { Card, C, Head, Shell, td, th } from "../_shared/brey-redesign";

const forecastRows = [
  ["Cota projetada", "1.043,827"],
  ["Patrimônio pós-batch", "R$ 218.340,91"],
  ["Cotas emitidas", "4,7912"],
  ["Cotas queimadas", "13,0135"],
  ["Taxa do dia", "R$ 2,41"],
];

export function FechamentoConfirmacao() {
  const [confirmed, setConfirmed] = useState(false);

  return (
    <Shell active="Fechar cota">
      <Head title="Fechar cota" />
      <div style={{ display: "flex", gap: 7, marginBottom: 16 }}>
        {["1 · Pré-requisitos", "2 · Conferir movimentos", "3 · Simular e confirmar"].map((step, index) => (
          <div key={step} style={{ flex: 1, padding: "10px 12px", borderRadius: 7, fontSize: 11, fontWeight: 800, background: index === 2 ? C.brand : "#dff2e9", color: index === 2 ? "#fff" : C.green, border: `1px solid ${index === 2 ? C.brand : C.border}` }}>{step}</div>
        ))}
      </div>

      <Card style={{ maxWidth: 850 }}>
        <div style={{ padding: "15px 16px", borderBottom: `1px solid ${C.border}` }}>
          <b style={{ fontSize: 14 }}>Prévia do lote · dry-run</b>
          <small style={{ display: "block", fontSize: 10, color: C.mute, marginTop: 4 }}>Estimativa calculada para 17/08/2026. A confirmação executa o fechamento oficial.</small>
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Campo projetado</th><th style={{ ...th, textAlign: "right" }}>Resultado</th></tr></thead>
          <tbody>{forecastRows.map(([label, value]) => (
            <tr key={label}>
              <td style={td}>{label}</td>
              <td style={{ ...td, textAlign: "right", fontFamily: "DM Mono", fontWeight: 800, color: label === "Cotas emitidas" ? C.green : label === "Cotas queimadas" ? C.red : C.ink }}>{value}</td>
            </tr>
          ))}</tbody>
        </table>
      </Card>

      <div style={{ maxWidth: 850, marginTop: 12, background: "#fff3d6", border: "1px solid #e6bb62", borderRadius: 8, padding: "12px 14px", fontSize: 11, color: "#704d17" }}>
        <b>Confirmação irreversível.</b> Após confirmar, a cota oficial, os movimentos do lote e a taxa diária serão registrados. Revise esta prévia antes de continuar.
      </div>
      <div style={{ maxWidth: 850, marginTop: 12, background: "#eef4f2", border: "1px solid #c8dfd8", borderRadius: 8, padding: "10px 13px", fontSize: 10, color: "#35645b" }}>
        <b>Regra de bloqueio:</b> a confirmação fica desabilitada se qualquer item do checklist estiver incompleto. Nesta prévia, os quatro itens foram validados.
      </div>
      <div style={{ maxWidth: 850, marginTop: 15, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <button data-testid="button-back-step-two" style={{ border: 0, background: "transparent", color: C.brand, fontWeight: 800, cursor: "pointer" }}>← Voltar ao passo 2</button>
        <div>
          <small style={{ display: "block", textAlign: "right", color: C.mute, fontSize: 10, marginBottom: 5 }}>Confirmo que revisei a prévia e desejo registrar o fechamento.</small>
          <button data-testid="button-confirm-closing" onClick={() => setConfirmed(true)} style={{ background: confirmed ? C.green : C.brand, color: "#fff", border: 0, borderRadius: 7, padding: "11px 16px", fontWeight: 800, cursor: "pointer" }}>{confirmed ? "Fechamento confirmado" : "Confirmar fechamento"}</button>
        </div>
      </div>
    </Shell>
  );
}