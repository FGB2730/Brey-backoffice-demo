import { Card, C, Head, Shell, td, th } from "../_shared/brey-redesign";

const checklist = [
  ["✓", "Preço do ativo registrado", "LFTS11 · R$ 117,42 · fonte de mercado", true],
  ["✓", "Calendário B3 / dia útil", "17/08/2026 classificado como dia útil", true],
  ["✓", "Saldo da conta de caixa", "R$ 198.340,91 conciliado às 09:42", true],
  ["!", "Aportes inválidos resolvidos", "1 aporte requer rejeição ou regularização", false],
] as const;

type MovementProps = {
  title: string;
  sum: string;
  rows: string[][];
  columns: string[];
};

export function Fechamento() {
  const steps = [
    { label: "1 · Pré-requisitos (pendente)", background: "#fff8e8", color: C.amber, border: "#e6bb62" },
    { label: "2 · Conferir movimentos", background: C.brand, color: "#fff", border: C.brand },
    { label: "3 · Simular e confirmar", background: "#fffdfa", color: C.mute, border: C.border },
  ];

  return (
    <Shell active="Fechar cota">
      <Head title="Fechar cota" />

      <div style={{ display: "flex", gap: 7, marginBottom: 16 }}>
        {steps.map((step) => (
          <div
            key={step.label}
            style={{
              flex: 1,
              padding: "10px 12px",
              borderRadius: 7,
              fontSize: 11,
              fontWeight: 800,
              background: step.background,
              color: step.color,
              border: `1px solid ${step.border}`,
            }}
          >
            {step.label}
          </div>
        ))}
      </div>

      <Card style={{ marginBottom: 12 }}>
        <div style={{ padding: "12px 15px", borderBottom: `1px solid ${C.border}` }}>
          <b style={{ fontSize: 13 }}>Checklist de fechamento</b>
          <span style={{ fontSize: 10, color: C.amber, marginLeft: 9, fontWeight: 800 }}>1 pendência bloqueia a simulação</span>
        </div>
        <div style={{ padding: 10, display: "grid", gap: 6 }}>
          {checklist.map(([mark, label, detail, complete]) => (
            <div key={label} style={{ display: "flex", gap: 10, alignItems: "center", background: complete ? "#eff9f3" : "#fff8e8", border: `1px solid ${complete ? "#cce9d9" : "#f0d99d"}`, borderRadius: 6, padding: "9px 10px" }}>
              <b style={{ color: complete ? C.green : C.amber }}>{mark}</b>
              <div><b style={{ fontSize: 11 }}>{label}</b><small style={{ display: "block", fontSize: 10, color: C.mute, marginTop: 2 }}>{detail}</small></div>
              {!complete && <button data-testid="button-resolve-invalid-contribution" style={{ marginLeft: "auto", background: "#fff", border: `1px solid ${C.amber}`, color: C.amber, borderRadius: 5, padding: "5px 8px", fontSize: 10, fontWeight: 800, cursor: "pointer" }}>Resolver</button>}
            </div>
          ))}
        </div>
      </Card>

      <div style={{ background: "#e9f3f1", padding: "9px 12px", borderRadius: 7, marginBottom: 12, fontSize: 11, color: "#275b54" }}>
        <b>Cotizando hoje</b> significa <code>cotizationDate = hoje</code>. Em regra, a cotização ocorre em D+1 após a solicitação.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Movement title="Aportes cotizando hoje" sum="+ R$ 15.000,00" columns={["Investidor", "Valor", "Solicitado"]} rows={[["Carlos Mendes", "R$ 5.000,00", "14/08"], ["Juliana Pires", "R$ 10.000,00", "15/08"]]} />
        <Movement title="Resgates cotizando hoje" sum="− 6,0000 cotas" columns={["Investidor", "Cotas", "Solicitado"]} rows={[["Camila Nogueira", "6,0000", "12/08"]]} />
      </div>

      <div style={{ marginTop: 14, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10 }}>
        <span style={{ fontSize: 10, color: C.amber }}>A simulação permanece bloqueada até a pendência ser resolvida.</span>
        <button disabled data-testid="button-simulate-disabled" style={{ background: "#dfdde0", color: "#88858c", border: 0, borderRadius: 7, padding: "10px 16px", fontWeight: 800, cursor: "not-allowed" }}>Simular</button>
      </div>
    </Shell>
  );
}

function Movement({ title, sum, rows, columns }: MovementProps) {
  return (
    <Card>
      <div style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between" }}>
        <b style={{ fontSize: 12 }}>{title}</b>
        <b style={{ fontSize: 10, color: title.startsWith("A") ? C.green : C.red }}>{sum}</b>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{columns.map((column) => <th style={th} key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row[0]}>
            {row.map((value, index) => <td style={{ ...td, fontFamily: index === 1 ? "DM Mono" : undefined, fontWeight: index === 0 ? 700 : 500 }} key={value}>{value}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </Card>
  );
}