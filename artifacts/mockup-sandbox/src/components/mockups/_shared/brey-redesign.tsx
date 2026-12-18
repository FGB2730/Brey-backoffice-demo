import type { CSSProperties, ReactNode } from "react";

export const C = {
  navy: "#202044",
  ink: "#292944",
  brand: "#393270",
  teal: "#257b70",
  green: "#287c54",
  red: "#b2443c",
  amber: "#b66b13",
  mute: "#77758a",
  border: "#dedde6",
  bg: "#f5f2ea",
  paper: "#fffdfa",
};

const groups: [string, string[]][] = [
  ["Hoje", ["Visão geral", "Fechar cota", "Preços de mercado"]],
  ["Movimentos", ["Aportes recebidos", "Resgates recebidos", "Exceções operacionais", "Planejamento de liquidez", "Resgates a pagar", "Pagamentos (FX Partner)"]],
  ["Patrimônio", ["Cotistas", "Carteira", "Histórico de cotas", "Receita BREY"]],
  ["Configurações", ["Calendário B3", "Produto", "Eventos FX Partner", "Log de auditoria"]],
];

export function Shell({ active, children }: { active: string; children: ReactNode }) {
  return <div style={{ minHeight: "100vh", background: C.bg, color: C.ink, fontFamily: "Manrope, sans-serif", display: "grid", gridTemplateColumns: "244px minmax(0,1fr)" }}>
    <aside style={{ background: C.navy, padding: "22px 14px", display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "0 10px 17px", borderBottom: "1px solid #ffffff19" }}>
        <b style={{ fontSize: 22, color: "#faf7ef", letterSpacing: "-.06em" }}><i style={{ fontStyle: "normal", color: "#6fc7ae" }}>B</i>REY</b>
        <div style={{ fontSize: 9, letterSpacing: ".18em", color: "#aaa8c4", marginTop: 3 }}>OPERAÇÕES DE FUNDOS</div>
      </div>
      <button data-testid="button-product-selector" style={{ margin: "15px 2px 8px", textAlign: "left", background: "#ffffff12", color: "#f5f3ff", border: "1px solid #ffffff18", borderRadius: 8, padding: 10, cursor: "pointer" }}>
        <small style={{ display: "block", color: "#a9a8bf", fontSize: 9, letterSpacing: ".12em" }}>PRODUTO ATIVO</small>
        <b style={{ fontSize: 11 }}>BREY Dinâmico FIC FIM</b><span style={{ float: "right", color: "#77d0b5" }}>⌄</span>
      </button>
      {groups.map(([title, items]) => <section key={title} style={{ marginTop: 8 }}>
        <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: ".12em", color: "#85839e", padding: "5px 8px" }}>{title}</div>
        {items.map((item) => <button key={item} data-testid={`nav-${item}`} style={{ width: "100%", textAlign: "left", border: 0, borderRadius: 6, padding: "6px 9px", margin: "1px 0", cursor: "pointer", fontSize: 11, color: item === active ? "#fff" : "#cbc9df", background: item === active ? C.brand : "transparent", fontWeight: item === active ? 800 : 500 }}>{item}</button>)}
      </section>)}
      <div style={{ marginTop: "auto", borderTop: "1px solid #ffffff19", padding: "14px 8px 0", fontSize: 11, color: "#ecebfa" }}><b>Operador Demo</b><br /><span style={{ fontSize: 10, color: "#aaa8bf" }}>demo-operador@brey.test</span></div>
    </aside>
    <main style={{ padding: "26px 30px", minWidth: 0 }}>{children}</main>
  </div>;
}

export function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ background: C.paper, border: `1px solid ${C.border}`, borderRadius: 10, boxShadow: "0 2px 8px #25234508", ...style }}>{children}</div>;
}

export function Head({ title, children }: { title: string; children?: ReactNode }) {
  return <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 }}>
    <div><h1 style={{ margin: 0, fontSize: 24, letterSpacing: "-.055em", color: C.navy }}>{title}</h1><div style={{ fontSize: 11, color: C.mute, marginTop: 5 }}>seg, 17 ago 2026 <span style={{ marginLeft: 8, padding: "3px 7px", borderRadius: 99, background: "#dff2e9", color: C.green, fontWeight: 800 }}>● Dia útil B3</span></div></div>
    {children}
  </div>;
}

export const th: CSSProperties = { fontSize: 9, textAlign: "left", padding: "8px 12px", color: C.mute, letterSpacing: ".08em", fontWeight: 800, textTransform: "uppercase", background: "#f8f6f0" };
export const td: CSSProperties = { padding: "10px 12px", fontSize: 11, borderTop: `1px solid ${C.border}` };