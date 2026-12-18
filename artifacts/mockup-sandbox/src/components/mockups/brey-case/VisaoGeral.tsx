import breyLogo from "./brey-logo.png";

export function VisaoGeral() {
  // Sidebar nav groups matching the real Shell.tsx
  const navGroups = [
    {
      label: "Operação diária",
      open: true,
      items: [
        { label: "Visão geral", active: true },
        { label: "Fechamento de cota" },
        { label: "Histórico de fechamentos" },
        { label: "NAV do dia" },
      ],
    },
    {
      label: "Aportes & Resgates",
      open: true,
      items: [
        { label: "Aportes recebidos" },
        { label: "Resgates recebidos" },
        { label: "Exceções Operacionais" },
        { label: "Planejamento de Liquidez" },
        { label: "Resgates a Pagar" },
        { label: "Pagamentos (FX Partner)" },
      ],
    },
    {
      label: "Patrimônio",
      open: false,
      items: [],
    },
    {
      label: "Configurações",
      open: false,
      items: [],
    },
  ];

  // Fund started Feb 2026 — Jan has no data
  const months = [
    { name: "Jan", mensal: null, acum: null },
    { name: "Fev", mensal: "+0.88%", acum: "+0.88%" },
    { name: "Mar", mensal: "+0.96%", acum: "+1.85%" },
    { name: "Abr", mensal: "+0.84%", acum: "+2.70%" },
    { name: "Mai", mensal: "+0.95%", acum: "+3.68%" },
    { name: "Jun", mensal: "+0.93%", acum: "+4.64%" },
    { name: "Jul", mensal: "+1.01%", acum: "+5.69%" },
    { name: "Ago", mensal: null, acum: null, current: true },
    { name: "Set", mensal: null, acum: null },
    { name: "Out", mensal: null, acum: null },
    { name: "Nov", mensal: null, acum: null },
    { name: "Dez", mensal: null, acum: null },
  ];

  return (
    <div
      style={{
        display: "flex",
        height: "100vh",
        width: "100%",
        fontFamily: "'Open Sans', 'Segoe UI', sans-serif",
        fontSize: 13,
        background: "#f6f7fb",
        overflow: "hidden",
      }}
    >
      {/* ── SIDEBAR ── */}
      <div
        style={{
          width: 240,
          minWidth: 240,
          background: "linear-gradient(180deg, #181650 0%, #0f0e3a 100%)",
          color: "#ccc",
          display: "flex",
          flexDirection: "column",
          padding: "18px 14px",
          height: "100%",
          boxSizing: "border-box",
          gap: 0,
        }}
      >
        {/* Logo */}
        <div style={{ padding: "4px 6px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
          <img
            src={breyLogo}
            alt="BREY Finance"
            style={{ width: "100%", maxWidth: 180, height: "auto", display: "block" }}
          />
          <span
            style={{
              paddingLeft: 2,
              fontSize: 11,
              color: "#9697b8",
              letterSpacing: "0.07em",
              textTransform: "uppercase",
              fontWeight: 600,
            }}
          >
            Backoffice
          </span>
        </div>

        {/* Divider */}
        <div style={{ height: 1, background: "rgba(255,255,255,0.10)", margin: "14px 0" }} />

        {/* Product selector */}
        <div style={{ marginBottom: 16 }}>
          <div
            style={{
              fontSize: 11,
              color: "#9697b8",
              letterSpacing: "0.07em",
              textTransform: "uppercase",
              fontWeight: 600,
              padding: "4px 6px",
              marginBottom: 4,
            }}
          >
            Produto
          </div>
          <div
            style={{
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.15)",
              borderRadius: 4,
              padding: "5px 8px",
              color: "#e0e0f0",
              fontSize: 12,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>BREY Main Product</span>
            <span style={{ fontSize: 10, color: "#9697b8" }}>▾</span>
          </div>
        </div>

        {/* Nav groups */}
        <nav style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {navGroups.map((group) => (
            <div key={group.label} style={{ display: "flex", flexDirection: "column", gap: 0 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "4px 6px",
                  borderRadius: 5,
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    fontSize: 11,
                    color: "#9697b8",
                    letterSpacing: "0.07em",
                    textTransform: "uppercase",
                    fontWeight: 600,
                  }}
                >
                  {group.label}
                </span>
                <span
                  style={{
                    fontSize: 9,
                    color: "#9697b8",
                    transform: group.open ? "rotate(90deg)" : "rotate(0deg)",
                    display: "inline-block",
                  }}
                >
                  ▶
                </span>
              </div>

              {group.open && group.items.map((item) => (
                <div
                  key={item.label}
                  style={{
                    padding: "6px 10px 6px 14px",
                    borderRadius: 4,
                    background: item.active ? "rgba(255,255,255,0.12)" : "transparent",
                    color: item.active ? "#ffffff" : "rgba(255,255,255,0.55)",
                    fontSize: 13,
                    cursor: "pointer",
                    marginTop: 2,
                    transition: "background 0.12s ease",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  {item.active && (
                    <span style={{ width: 3, height: 14, background: "#7c6bff", borderRadius: 2, flexShrink: 0 }} />
                  )}
                  {item.label}
                </div>
              ))}
            </div>
          ))}
        </nav>
      </div>

      {/* ── MAIN CONTENT ── */}
      <div style={{ flex: 1, overflowY: "auto", padding: "24px 28px", background: "#f6f7fb" }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 20 }}>
          <h1
            style={{
              margin: 0,
              fontSize: 22,
              fontWeight: 700,
              color: "#0c0a09",
              fontFamily: "'Montserrat', 'Open Sans', sans-serif",
            }}
          >
            Visão Geral
          </h1>
          <span style={{ color: "#9aa0b0", fontSize: 12 }}>última atualização: 31/07/2026</span>
        </div>

        {/* Row 1 — Métricas do fundo */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14, marginBottom: 14 }}>
          {[
            { label: "ÚLTIMA COTA", value: "107,43892610", mono: true, sub: "31/07/2026" },
            { label: "COTAS EM CIRCULAÇÃO", value: "1.012,38201500", mono: true, sub: "31/07/2026" },
            { label: "NAV (PÓS-BATCH)", value: "R$ 108.742,17", mono: true, sub: "31/07/2026" },
            { label: "DIAS FECHADOS", value: "112", mono: false, sub: "desde 19/02/2026" },
          ].map((card) => (
            <div
              key={card.label}
              style={{
                background: "#ffffff",
                borderRadius: 6,
                padding: "14px 16px",
                border: "1px solid #e3e5ed",
              }}
            >
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: "#586174",
                  letterSpacing: "0.07em",
                  textTransform: "uppercase",
                  marginBottom: 8,
                }}
              >
                {card.label}
              </div>
              <div
                style={{
                  fontSize: 17,
                  fontWeight: 700,
                  color: "#181650",
                  marginBottom: 4,
                  fontFamily: card.mono
                    ? "'JetBrains Mono', 'Fira Mono', ui-monospace, monospace"
                    : "inherit",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {card.value}
              </div>
              <div style={{ fontSize: 11, color: "#9aa0b0" }}>{card.sub}</div>
            </div>
          ))}
        </div>

        {/* Row 2 — Rentabilidade */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14, marginBottom: 18 }}>
          {[
            { label: "RENTABILIDADE ACUMULADA", value: "+5.69%", sub: "desde o início (fev/2026)" },
            { label: "RENTABILIDADE MENSAL", value: "+1.01%", sub: "em 07/2026" },
            { label: "ANUALIZADA (252 D.U.)", value: "+13.62%", sub: "projeção" },
            { label: "MÉDIA MENSAL", value: "+0.93%", sub: "sobre 6 meses" },
          ].map((card) => (
            <div
              key={card.label}
              style={{
                background: "#ffffff",
                borderRadius: 6,
                padding: "14px 16px",
                border: "1px solid #e3e5ed",
              }}
            >
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: "#586174",
                  letterSpacing: "0.07em",
                  textTransform: "uppercase",
                  marginBottom: 8,
                }}
              >
                {card.label}
              </div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 700,
                  color: "#0f6b3a",
                  fontFamily: "'JetBrains Mono', ui-monospace, monospace",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {card.value}
              </div>
              <div style={{ fontSize: 11, color: "#9aa0b0", marginTop: 4 }}>{card.sub}</div>
            </div>
          ))}
        </div>

        {/* Monthly grid */}
        <div
          style={{
            background: "#ffffff",
            borderRadius: 6,
            padding: "16px",
            border: "1px solid #e3e5ed",
            marginBottom: 16,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 14,
            }}
          >
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "#181650",
                textTransform: "uppercase",
                letterSpacing: "0.07em",
              }}
            >
              Desempenho por mês
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11, color: "#9aa0b0" }}>Ano:</span>
              <select
                style={{
                  fontSize: 12,
                  padding: "2px 8px",
                  border: "1px solid #e3e5ed",
                  borderRadius: 4,
                  background: "#fff",
                  color: "#181650",
                }}
                defaultValue="2026"
              >
                <option>2026</option>
              </select>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8 }}>
            {months.map((m) => (
              <div
                key={m.name}
                style={{
                  border: m.current ? "2px solid #181650" : "1px solid #e3e5ed",
                  borderRadius: 5,
                  padding: "10px 8px",
                  textAlign: "center",
                  background: m.current ? "#eef0f8" : "#fafbfd",
                }}
              >
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#586174",
                    marginBottom: 6,
                  }}
                >
                  {m.name}
                </div>
                {m.mensal ? (
                  <>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: "#0f6b3a",
                        fontFamily: "ui-monospace, monospace",
                      }}
                    >
                      {m.mensal}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        color: "#0f6b3a",
                        fontFamily: "ui-monospace, monospace",
                        marginTop: 2,
                      }}
                    >
                      {m.acum}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 14, color: "#d0d3df" }}>—</div>
                )}
              </div>
            ))}
          </div>
          <div style={{ marginTop: 10, fontSize: 10, color: "#9aa0b0" }}>
            Linha superior: rentabilidade mensal · Linha inferior: acumulada no ano
          </div>
        </div>

        {/* Bottom row */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 14 }}>
          {/* Aportes Pendentes */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: 6,
              padding: "14px 16px",
              border: "1px solid #e3e5ed",
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "#181650",
                textTransform: "uppercase",
                letterSpacing: "0.07em",
                marginBottom: 14,
              }}
            >
              Aportes Pendentes
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 10,
                paddingBottom: 10,
                borderBottom: "1px solid #f0f1f5",
              }}
            >
              <span style={{ color: "#586174" }}>Quantidade</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#a85b00",
                  fontSize: 18,
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                3
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#586174" }}>Valor total</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#181650",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                R$ 47.500,00
              </span>
            </div>
          </div>

          {/* Resgates Pendentes */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: 6,
              padding: "14px 16px",
              border: "1px solid #e3e5ed",
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "#181650",
                textTransform: "uppercase",
                letterSpacing: "0.07em",
                marginBottom: 14,
              }}
            >
              Resgates Pendentes
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 10,
                paddingBottom: 10,
                borderBottom: "1px solid #f0f1f5",
              }}
            >
              <span style={{ color: "#586174" }}>Quantidade</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#a85b00",
                  fontSize: 18,
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                1
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#586174" }}>Cotas solicitadas</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#181650",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                12,50000000
              </span>
            </div>
          </div>

          {/* Cotistas & Receita */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: 6,
              padding: "14px 16px",
              border: "1px solid #e3e5ed",
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "#181650",
                textTransform: "uppercase",
                letterSpacing: "0.07em",
                marginBottom: 14,
              }}
            >
              Cotistas &amp; Receita BREY
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}
            >
              <span style={{ color: "#586174" }}>Cotistas ativos</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#181650",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                8
              </span>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}
            >
              <span style={{ color: "#586174" }}>Receita acumulada</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#181650",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                R$ 318,74
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ color: "#586174" }}>A receber</span>
              <span
                style={{
                  fontWeight: 700,
                  color: "#181650",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                R$ 318,74
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
