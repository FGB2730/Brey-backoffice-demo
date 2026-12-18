import { useState } from "react";
import { Card, C, Head, Shell } from "../_shared/brey-redesign";

type Tone = "done" | "active" | "waiting" | "risk";

const buttonBase = {
  borderRadius: 7,
  padding: "9px 12px",
  fontSize: 10,
  fontWeight: 800,
  cursor: "pointer",
  transition: "transform 160ms ease, background 160ms ease, border-color 160ms ease, color 160ms ease",
} as const;

const activity = [
  { time: "09:42", title: "Conciliação de caixa concluída", detail: "Saldo conferido para o fechamento", tone: "done" as Tone },
  { time: "09:31", title: "Aportes recebidos identificados", detail: "Carlos Mendes e Juliana Pires", tone: "done" as Tone },
  { time: "09:18", title: "Preço de LFTS11 solicitado", detail: "Aguardando confirmação da fonte", tone: "active" as Tone },
  { time: "Próximo", title: "Confirmar preço de mercado", detail: "Libera simulação e fechamento da cota", tone: "risk" as Tone },
];

const stages: { number: string; label: string; detail: string; tone: Tone }[] = [
  { number: "01", label: "Abertura", detail: "NF conferida", tone: "done" },
  { number: "02", label: "Preços", detail: "1 confirmação", tone: "active" },
  { number: "03", label: "Fechamento", detail: "aguardando preço", tone: "waiting" },
  { number: "04", label: "Pós-fechamento", detail: "3 movimentos", tone: "waiting" },
];

export function TodayCockpit() {
  const [priceConfirmed, setPriceConfirmed] = useState(false);
  const [nfReviewed, setNfReviewed] = useState(false);
  const [showD1, setShowD1] = useState(false);
  const [showBusinessForm, setShowBusinessForm] = useState(false);
  const [businessType, setBusinessType] = useState("Aporte");
  const [businessValue, setBusinessValue] = useState("");
  const [registeredBusiness, setRegisteredBusiness] = useState(false);

  const registerBusiness = () => {
    setRegisteredBusiness(true);
    setShowBusinessForm(false);
    setBusinessValue("");
  };

  const goToClosing = () => {
    if (priceConfirmed) {
      window.location.href = "/__mockup/preview/brey-redesign/Fechamento";
    }
  };

  return (
    <Shell active="Visão geral">
      <style>{`
        .brey-today {
          --line: ${C.border};
          --soft: #f8f6f0;
          max-width: 1400px;
          margin: 0 auto;
          color: ${C.ink};
        }
        .brey-today button:hover:not(:disabled) { transform: translateY(-1px); }
        .brey-today button:active:not(:disabled) { transform: translateY(0); }
        .brey-today .cockpit-top {
          display: flex;
          justify-content: space-between;
          gap: 20px;
          align-items: flex-start;
          margin-bottom: 16px;
        }
        .brey-today .date-note {
          display: flex;
          align-items: center;
          gap: 8px;
          color: ${C.mute};
          font-size: 10px;
          white-space: nowrap;
        }
        .brey-today .live-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: ${C.green};
          box-shadow: 0 0 0 3px #e0f1e7;
        }
        .brey-today .focus-strip {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 15px;
          padding: 12px 14px;
          background: #eeedf8;
          border: 1px solid #dcd9ef;
          border-left: 3px solid ${C.brand};
          border-radius: 8px;
          margin-bottom: 14px;
        }
        .brey-today .focus-copy { display: flex; align-items: center; gap: 10px; min-width: 0; }
        .brey-today .focus-mark {
          width: 24px; height: 24px; display: grid; place-items: center;
          border-radius: 6px; background: ${C.brand}; color: #fff; font-size: 12px; font-weight: 900;
        }
        .brey-today .focus-strip b { font-size: 12px; }
        .brey-today .focus-strip span { display: block; margin-top: 2px; color: ${C.mute}; font-size: 10px; }
        .brey-today .quiet-link {
          border: 0; background: transparent; color: ${C.brand}; padding: 5px 0;
          font-size: 10px; font-weight: 800; cursor: pointer; white-space: nowrap;
        }
        .brey-today .stage-rail {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 7px;
          margin-bottom: 14px;
        }
        .brey-today .stage {
          position: relative;
          display: grid;
          grid-template-columns: 27px 1fr;
          align-items: center;
          gap: 8px;
          min-height: 51px;
          padding: 8px 10px;
          border: 1px solid ${C.border};
          border-radius: 8px;
          background: ${C.paper};
        }
        .brey-today .stage:not(:last-child)::after {
          content: "";
          position: absolute;
          width: 7px;
          height: 1px;
          right: -8px;
          top: 25px;
          background: ${C.border};
        }
        .brey-today .stage-number {
          width: 27px; height: 27px; display: grid; place-items: center;
          border-radius: 50%; font: 800 9px "DM Mono", monospace;
        }
        .brey-today .stage.done { border-color: #c9e5d5; background: #f4faf6; }
        .brey-today .stage.done .stage-number { background: #dff2e7; color: ${C.green}; }
        .brey-today .stage.active { border-color: #d0c9ee; background: #f5f2fb; box-shadow: inset 0 -2px 0 ${C.brand}; }
        .brey-today .stage.active .stage-number { background: ${C.brand}; color: #fff; }
        .brey-today .stage.waiting .stage-number { background: #f1f0ed; color: ${C.mute}; }
        .brey-today .stage-label { display: block; font-size: 11px; font-weight: 850; }
        .brey-today .stage-detail { display: block; color: ${C.mute}; font-size: 9px; margin-top: 2px; }
        .brey-today .main-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.48fr) minmax(295px, .82fr);
          gap: 13px;
          align-items: start;
        }
        .brey-today .left-stack, .brey-today .right-stack { display: grid; gap: 13px; min-width: 0; }
        .brey-today .section-pad { padding: 15px 16px; }
        .brey-today .section-head {
          display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
          margin-bottom: 13px;
        }
        .brey-today .eyebrow { color: ${C.mute}; font-size: 9px; font-weight: 900; letter-spacing: .12em; }
        .brey-today h2 { margin: 5px 0 0; color: ${C.navy}; font-size: 17px; letter-spacing: -.035em; }
        .brey-today .subcopy { margin: 5px 0 0; color: ${C.mute}; font-size: 10px; line-height: 1.45; }
        .brey-today .status-pill {
          display: inline-flex; align-items: center; gap: 5px; border-radius: 20px; padding: 5px 8px;
          font-size: 9px; font-weight: 900; white-space: nowrap;
        }
        .brey-today .status-pill.done { color: ${C.green}; background: #e9f7ee; }
        .brey-today .status-pill.active { color: ${C.amber}; background: #fff5df; }
        .brey-today .status-pill.waiting { color: ${C.mute}; background: #f1f0ed; }
        .brey-today .status-pill.risk { color: ${C.red}; background: #fcecea; }
        .brey-today .price-panel {
          display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 16px;
          padding: 13px; border-radius: 8px; border: 1px solid #efd9a6; background: #fff9eb;
        }
        .brey-today .price-main { display: flex; align-items: center; gap: 11px; min-width: 0; }
        .brey-today .price-icon {
          width: 34px; height: 34px; border-radius: 8px; display: grid; place-items: center;
          color: ${C.amber}; background: #ffedc2; font: 800 11px "DM Mono", monospace;
        }
        .brey-today .price-title { font-size: 12px; font-weight: 850; }
        .brey-today .price-detail { margin-top: 3px; color: #88621e; font-size: 10px; line-height: 1.35; }
        .brey-today .price-number { color: ${C.navy}; font: 800 15px "DM Mono", monospace; }
        .brey-today .price-source { display: block; color: ${C.mute}; font: 9px "DM Mono", monospace; margin-top: 3px; }
        .brey-today .primary-btn {
          border: 1px solid ${C.brand}; background: ${C.brand}; color: #fff; border-radius: 7px;
          padding: 10px 13px; font-size: 10px; font-weight: 850; cursor: pointer; white-space: nowrap;
        }
        .brey-today .secondary-btn {
          ${buttonBase};
          border: 1px solid ${C.border}; background: ${C.paper}; color: ${C.brand};
        }
        .brey-today .confirm-btn {
          ${buttonBase};
          border: 1px solid ${C.amber}; background: #fffdfa; color: ${C.amber}; white-space: nowrap;
        }
        .brey-today .confirm-btn.is-confirmed { border-color: #b9ddc7; color: ${C.green}; background: #f5fbf7; }
        .brey-today .dependency {
          display: grid; grid-template-columns: 1fr 34px 1fr 34px 1fr; gap: 6px; align-items: center;
          padding: 12px; background: #f8f7f3; border-radius: 8px; border: 1px solid ${C.border};
        }
        .brey-today .dependency-node { min-width: 0; }
        .brey-today .dependency-node b { display: block; color: ${C.navy}; font-size: 10px; }
        .brey-today .dependency-node span { display: block; margin-top: 4px; color: ${C.mute}; font-size: 9px; line-height: 1.3; }
        .brey-today .dependency-node.is-unlocked b { color: ${C.green}; }
        .brey-today .dependency-node.is-locked b { color: ${C.mute}; }
        .brey-today .dependency-line { height: 1px; background: ${C.border}; position: relative; }
        .brey-today .dependency-line::after { content: "›"; position: absolute; right: -1px; top: -9px; color: ${C.mute}; font-size: 15px; }
        .brey-today .closing-footer {
          display: flex; justify-content: space-between; align-items: center; gap: 12px;
          margin-top: 12px; padding-top: 12px; border-top: 1px solid ${C.border};
        }
        .brey-today .closing-footer small { color: ${C.mute}; font-size: 9px; line-height: 1.35; }
        .brey-today .closing-footer small b { color: ${C.brand}; }
        .brey-today .disabled-btn { background: #e6e4e5; border-color: #e6e4e5; color: #96939a; cursor: not-allowed; }
        .brey-today .nf-row {
          display: flex; align-items: center; gap: 10px; padding: 11px 12px;
          border: 1px solid #cce7d6; background: #f3faf5; border-radius: 8px;
        }
        .brey-today .check-mark {
          width: 23px; height: 23px; display: grid; place-items: center; border-radius: 50%;
          background: #d8efdf; color: ${C.green}; font-size: 12px; font-weight: 900;
        }
        .brey-today .nf-copy { min-width: 0; flex: 1; }
        .brey-today .nf-copy b { display: block; font-size: 11px; }
        .brey-today .nf-copy span { display: block; margin-top: 3px; color: ${C.mute}; font-size: 9px; }
        .brey-today .movement-summary {
          display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 7px; margin-bottom: 11px;
        }
        .brey-today .movement {
          padding: 10px; border-radius: 7px; background: #f8f6f0; border: 1px solid #ebe9e1;
        }
        .brey-today .movement small { display: block; color: ${C.mute}; font-size: 8px; letter-spacing: .07em; font-weight: 800; }
        .brey-today .movement b { display: block; margin-top: 6px; font-size: 13px; font-family: "DM Mono", monospace; }
        .brey-today .movement span { display: block; margin-top: 3px; color: ${C.mute}; font-size: 9px; }
        .brey-today .movement.in b { color: ${C.green}; }
        .brey-today .movement.out b { color: ${C.red}; }
        .brey-today .operation-list { display: grid; gap: 0; }
        .brey-today .operation-item {
          display: grid; grid-template-columns: 7px minmax(0,1fr) auto; gap: 10px; align-items: center;
          padding: 9px 0; border-top: 1px solid ${C.border};
        }
        .brey-today .operation-dot { width: 7px; height: 7px; border-radius: 50%; background: ${C.green}; }
        .brey-today .operation-dot.red { background: ${C.red}; }
        .brey-today .operation-item b { display: block; font-size: 10px; }
        .brey-today .operation-item span { display: block; color: ${C.mute}; margin-top: 2px; font-size: 9px; }
        .brey-today .operation-value { color: ${C.ink}; font: 800 10px "DM Mono", monospace; white-space: nowrap; }
        .brey-today .register-form {
          margin-top: 11px; padding: 11px; border: 1px solid #d4cfee; border-radius: 8px; background: #f7f5fd;
        }
        .brey-today .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .brey-today .field-label { display: block; color: ${C.mute}; font-size: 8px; font-weight: 900; letter-spacing: .08em; margin-bottom: 4px; }
        .brey-today .field-input {
          width: 100%; box-sizing: border-box; padding: 8px; border: 1px solid ${C.border}; border-radius: 5px;
          background: #fffdfa; color: ${C.ink}; font: 10px "Manrope", sans-serif; outline: none;
        }
        .brey-today .field-input:focus { border-color: ${C.brand}; box-shadow: 0 0 0 2px #e5e1f4; }
        .brey-today .form-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 9px; }
        .brey-today .registered-note {
          margin-top: 10px; padding: 9px 10px; border-radius: 6px; background: #edf8f1; color: ${C.green};
          border: 1px solid #cde6d6; font-size: 10px; font-weight: 800;
        }
        .brey-today .liquidity-card { background: #f1f0f8; border-color: #dcd9ec; }
        .brey-today .liquidity-chain { display: grid; gap: 0; margin-top: 13px; }
        .brey-today .liquidity-step {
          display: grid; grid-template-columns: 24px 1fr auto; gap: 9px; align-items: center; position: relative; min-height: 41px;
        }
        .brey-today .liquidity-step:not(:last-child)::before {
          content: ""; position: absolute; left: 11px; top: 25px; width: 1px; height: 28px; background: #c9c5df;
        }
        .brey-today .liquidity-number {
          width: 23px; height: 23px; display: grid; place-items: center; border-radius: 50%;
          background: #dedaf0; color: ${C.brand}; font: 800 9px "DM Mono", monospace; z-index: 1;
        }
        .brey-today .liquidity-step b { display: block; color: ${C.navy}; font-size: 10px; }
        .brey-today .liquidity-step span { display: block; color: ${C.mute}; font-size: 9px; margin-top: 2px; }
        .brey-today .liquidity-date { color: ${C.brand}; font: 800 9px "DM Mono", monospace; white-space: nowrap; }
        .brey-today .d1-detail {
          margin-top: 10px; padding: 9px 10px; border-radius: 6px; border-left: 2px solid ${C.brand};
          background: #e8e6f3; color: #555170; font-size: 10px; line-height: 1.4;
        }
        .brey-today .timeline-card { overflow: hidden; }
        .brey-today .timeline-row {
          display: grid; grid-template-columns: 45px 9px 1fr; gap: 8px; align-items: start; padding: 9px 15px;
          border-top: 1px solid ${C.border};
        }
        .brey-today .timeline-time { color: ${C.mute}; font: 9px "DM Mono", monospace; padding-top: 1px; }
        .brey-today .timeline-pin { width: 8px; height: 8px; margin-top: 2px; border-radius: 50%; background: ${C.green}; box-shadow: 0 0 0 3px #e7f4eb; }
        .brey-today .timeline-pin.active { background: ${C.brand}; box-shadow: 0 0 0 3px #e8e5f6; }
        .brey-today .timeline-pin.risk { background: ${C.amber}; box-shadow: 0 0 0 3px #fff0cf; }
        .brey-today .timeline-row b { display: block; font-size: 10px; }
        .brey-today .timeline-row span { display: block; color: ${C.mute}; font-size: 9px; margin-top: 2px; }
        .brey-today .trust-note {
          display: flex; gap: 8px; align-items: flex-start; padding: 11px 12px; border-radius: 8px;
          background: #f4f2eb; color: ${C.mute}; font-size: 9px; line-height: 1.4;
        }
        .brey-today .trust-note b { color: ${C.ink}; display: block; margin-bottom: 2px; font-size: 10px; }
        @media (max-width: 900px) {
          .brey-today .main-grid { grid-template-columns: 1fr; }
          .brey-today .right-stack { grid-template-columns: 1fr 1fr; }
          .brey-today .timeline-card, .brey-today .trust-note { grid-column: span 2; }
        }
        @media (max-width: 760px) {
          body:has(.brey-today) > div { grid-template-columns: 1fr !important; }
          body:has(.brey-today) aside { display: none !important; }
          body:has(.brey-today) main { padding: 18px 14px !important; }
          .brey-today .cockpit-top { display: block; }
          .brey-today .date-note { margin-top: 10px; }
          .brey-today .focus-strip { align-items: flex-start; }
          .brey-today .focus-strip .quiet-link { display: none; }
          .brey-today .stage-rail { grid-template-columns: 1fr 1fr; }
          .brey-today .stage:not(:last-child)::after { display: none; }
          .brey-today .right-stack { grid-template-columns: 1fr; }
          .brey-today .timeline-card, .brey-today .trust-note { grid-column: auto; }
        }
        @media (max-width: 460px) {
          .brey-today .price-panel { grid-template-columns: 1fr; }
          .brey-today .price-panel .confirm-btn { width: 100%; }
          .brey-today .dependency { grid-template-columns: 1fr; gap: 8px; }
          .brey-today .dependency-line { display: none; }
          .brey-today .closing-footer { align-items: stretch; flex-direction: column; }
          .brey-today .closing-footer button { width: 100%; }
          .brey-today .movement-summary { grid-template-columns: 1fr; }
          .brey-today .form-grid { grid-template-columns: 1fr; }
        }
      `}</style>

      <div className="brey-today">
        <div className="cockpit-top">
          <Head title="Hoje — Cockpit da operação">
            <div className="date-note"><span className="live-dot" /> Atualizado às 09:42 · operação em andamento</div>
          </Head>
        </div>

        <div className="focus-strip">
          <div className="focus-copy">
            <div className="focus-mark">{priceConfirmed ? "2" : "!"}</div>
            <div>
              <b>{priceConfirmed ? "Pré-requisito resolvido. A cota pode ser fechada." : "Seu próximo passo: confirmar o preço de mercado."}</b>
              <span>{priceConfirmed ? "A simulação e o fechamento oficial estão disponíveis para revisão." : "Este é o único item que mantém o fechamento de hoje em espera."}</span>
            </div>
          </div>
          <button className="quiet-link" onClick={() => setShowD1(true)} data-testid="button-see-tomorrow-top">Ver impacto de amanhã →</button>
        </div>

        <div className="stage-rail" aria-label="Etapas da rotina de hoje">
          {stages.map((stage) => (
            <div className={`stage ${stage.tone}`} key={stage.number}>
              <div className="stage-number">{stage.number}</div>
              <div><span className="stage-label">{stage.label}</span><span className="stage-detail">{stage.number === "02" && priceConfirmed ? "confirmado" : stage.detail}</span></div>
            </div>
          ))}
        </div>

        <div className="main-grid">
          <div className="left-stack">
            <Card style={{ padding: 0, overflow: "hidden" }}>
              <div className="section-pad">
                <div className="section-head">
                  <div>
                    <span className="eyebrow">AGORA · PRÉ-REQUISITO DO FECHAMENTO</span>
                    <h2>Confirmar preços de mercado</h2>
                    <p className="subcopy">A última cotação de LFTS11 ainda precisa ser conferida antes de calcular a cota oficial.</p>
                  </div>
                  <span className={`status-pill ${priceConfirmed ? "done" : "active"}`}>{priceConfirmed ? "Confirmado" : "Bloqueia a cota"}</span>
                </div>
                <div className="price-panel">
                  <div className="price-main">
                    <div className="price-icon">ETF</div>
                    <div>
                      <div className="price-title">LFTS11 · ETF de renda fixa</div>
                      <div className="price-detail">Fechamento de sexta, 14 ago · fonte de mercado</div>
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="price-number">R$ 117,42</div>
                    <span className="price-source">09:18 · recebido</span>
                  </div>
                  <button
                    data-testid="button-confirm-market-price"
                    className={`confirm-btn ${priceConfirmed ? "is-confirmed" : ""}`}
                    onClick={() => setPriceConfirmed((value) => !value)}
                  >
                    {priceConfirmed ? "Preço confirmado" : "Confirmar preço"}
                  </button>
                </div>
              </div>
              <div style={{ padding: "10px 16px", borderTop: `1px solid ${C.border}`, background: "#faf9f5", display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ color: priceConfirmed ? C.green : C.amber, fontSize: 12, fontWeight: 900 }}>{priceConfirmed ? "OK" : "!"}</span>
                <span style={{ color: C.mute, fontSize: 9 }}>{priceConfirmed ? "Valor registrado para este fechamento. O próximo passo foi liberado abaixo." : "Sem esta confirmação, a cota oficial não pode ser simulada com segurança."}</span>
              </div>
            </Card>

            <Card style={{ padding: 16 }}>
              <div className="section-head">
                <div>
                  <span className="eyebrow">DEPENDÊNCIA VISÍVEL</span>
                  <h2>Fechamento da cota</h2>
                  <p className="subcopy">O cálculo segue a ordem certa: preço confirmado, simulação revisada, fechamento oficial.</p>
                </div>
                <span className={`status-pill ${priceConfirmed ? "done" : "waiting"}`}>{priceConfirmed ? "Disponível" : "Em espera"}</span>
              </div>
              <div className="dependency">
                <div className={`dependency-node ${priceConfirmed ? "is-unlocked" : ""}`}><b>Preço de mercado</b><span>{priceConfirmed ? "LFTS11 confirmado" : "Aguardando sua confirmação"}</span></div>
                <div className="dependency-line" />
                <div className={`dependency-node ${priceConfirmed ? "is-unlocked" : "is-locked"}`}><b>Simular cota</b><span>{priceConfirmed ? "Pronto para revisar" : "Liberado após preço"}</span></div>
                <div className="dependency-line" />
                <div className={`dependency-node ${priceConfirmed ? "is-unlocked" : "is-locked"}`}><b>Fechamento oficial</b><span>{priceConfirmed ? "Disponível no próximo passo" : "Ainda bloqueado"}</span></div>
              </div>
              <div className="closing-footer">
                <small>{priceConfirmed ? <>Tudo certo para seguir. <b>Revise os movimentos no fechamento.</b></> : <>O botão será liberado quando o preço estiver confirmado.</>}</small>
                <button
                  data-testid="button-open-closing"
                  className={`primary-btn ${priceConfirmed ? "" : "disabled-btn"}`}
                  disabled={!priceConfirmed}
                  onClick={goToClosing}
                >
                  Fechar cota de hoje →
                </button>
              </div>
            </Card>

            <Card style={{ padding: 16 }}>
              <div className="section-head">
                <div>
                  <span className="eyebrow">DEPOIS DO FECHAMENTO</span>
                  <h2>Movimentos que pedem seguimento</h2>
                  <p className="subcopy">Assim que a cota for fechada, estes negócios passam para a rotina operacional.</p>
                </div>
                <span className="status-pill waiting">3 movimentos</span>
              </div>
              <div className="movement-summary">
                <div className="movement in"><small>APORTES</small><b>2</b><span>R$ 15.000,00</span></div>
                <div className="movement out"><small>RESGATE</small><b>1</b><span>13,0135 cotas</span></div>
                <div className="movement"><small>PRÓXIMO</small><b style={{ color: C.brand, fontFamily: "Manrope, sans-serif", fontSize: 11 }}>Registrar</b><span>negócio de compra/venda</span></div>
              </div>
              <div className="operation-list">
                <div className="operation-item">
                  <span className="operation-dot" />
                  <div><b>Registrar dois aportes</b><span>Carlos Mendes · Juliana Pires</span></div>
                  <span className="operation-value">+ R$ 15 mil</span>
                </div>
                <div className="operation-item">
                  <span className="operation-dot red" />
                  <div><b>Registrar um resgate</b><span>Camila Nogueira · saída após cotização</span></div>
                  <span className="operation-value">− 13,0135</span>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 11 }}>
                <button data-testid="button-register-business" className="primary-btn" onClick={() => setShowBusinessForm((value) => !value)}>
                  {showBusinessForm ? "Fechar registro" : "Registrar negócio"}
                </button>
              </div>
              {showBusinessForm && (
                <div className="register-form">
                  <div style={{ fontSize: 11, fontWeight: 850, color: C.navy, marginBottom: 9 }}>Novo registro operacional</div>
                  <div className="form-grid">
                    <label><span className="field-label">TIPO</span><select className="field-input" value={businessType} onChange={(event) => setBusinessType(event.target.value)}><option>Aporte</option><option>Resgate</option></select></label>
                    <label><span className="field-label">VALOR OU COTAS</span><input className="field-input" value={businessValue} onChange={(event) => setBusinessValue(event.target.value)} placeholder="Ex.: R$ 5.000,00" /></label>
                  </div>
                  <div className="form-actions">
                    <button className="secondary-btn" onClick={() => setShowBusinessForm(false)}>Cancelar</button>
                    <button className="primary-btn" onClick={registerBusiness}>Salvar registro</button>
                  </div>
                </div>
              )}
              {registeredBusiness && <div className="registered-note" data-testid="business-registered-state">Registro local criado: {businessType.toLowerCase()} enviado para conferência.</div>}
            </Card>
          </div>

          <div className="right-stack">
            <Card style={{ padding: 16 }}>
              <div className="section-head">
                <div>
                  <span className="eyebrow">ABERTURA DO DIA</span>
                  <h2>Documentos conferidos</h2>
                </div>
                <span className="status-pill done">{nfReviewed ? "Revisado" : "Completo"}</span>
              </div>
              <div className="nf-row">
                <div className="check-mark">OK</div>
                <div className="nf-copy"><b>Nenhum NF pendente</b><span>Operações de sexta, 14 ago · pasta revisada</span></div>
                <button data-testid="button-review-nf" className="secondary-btn" onClick={() => setNfReviewed((value) => !value)}>{nfReviewed ? "Revisado" : "Revisar"}</button>
              </div>
              <p style={{ margin: "9px 0 0", color: C.mute, fontSize: 9, lineHeight: 1.4 }}>{nfReviewed ? "Confirmação local registrada às 09:44. Nenhum documento precisa ser enviado." : "A abertura está completa. Use revisar para registrar que você viu a pasta de documentos."}</p>
            </Card>

            <Card style={{ padding: 16, background: "#f1f0f8", borderColor: "#dcd9ec" }}>
              <div className="section-head">
                <div>
                  <span className="eyebrow">LIQUIDEZ · D+1</span>
                  <h2>O resgate de Camila</h2>
                  <p className="subcopy">O que acontece com o dinheiro depois da venda.</p>
                </div>
                <span className="status-pill active">Acompanhar</span>
              </div>
              <div className="liquidity-chain">
                <div className="liquidity-step"><div className="liquidity-number">1</div><div><b>Venda das cotas</b><span>Após o fechamento de hoje</span></div><span className="liquidity-date">17 AGO</span></div>
                <div className="liquidity-step"><div className="liquidity-number">2</div><div><b>Dinheiro chega ao caixa</b><span>Amanhã, no próximo dia útil</span></div><span className="liquidity-date">18 AGO</span></div>
                <div className="liquidity-step"><div className="liquidity-number">3</div><div><b>PIX para o cotista</b><span>Pagamento após a liquidação</span></div><span className="liquidity-date">20 AGO</span></div>
              </div>
              <button data-testid="button-inspect-d1" className="quiet-link" style={{ marginTop: 10 }} onClick={() => setShowD1((value) => !value)}>
                {showD1 ? "Ocultar detalhe D+1 ↑" : "Entender o impacto de amanhã →"}
              </button>
              {showD1 && <div className="d1-detail" data-testid="d1-consequence-detail"><b>Amanhã o caixa recebe o valor da venda.</b> A equipe só envia o PIX depois que a liquidação for confirmada. Por isso, este resgate já aparece na agenda de pagamentos, mesmo antes do fechamento de hoje.</div>}
            </Card>

            <Card style={{ overflow: "hidden" }}>
              <div className="section-pad" style={{ paddingBottom: 11 }}>
                <div className="section-head" style={{ marginBottom: 0 }}>
                  <div><span className="eyebrow">RITMO DA OPERAÇÃO</span><h2>O que aconteceu e vem agora</h2></div>
                  <span style={{ color: C.mute, fontSize: 9 }}>Hoje</span>
                </div>
              </div>
              {activity.map((item) => (
                <div className="timeline-row" key={item.time + item.title}>
                  <span className="timeline-time">{item.time}</span>
                  <span className={`timeline-pin ${item.tone === "risk" ? "risk" : item.tone === "active" ? "active" : ""}`} />
                  <div><b>{item.title}</b><span>{item.detail}</span></div>
                </div>
              ))}
            </Card>

            <div className="trust-note">
              <span style={{ color: C.green, fontSize: 12, fontWeight: 900 }}>i</span>
              <div><b>Operação rastreável</b> Cada confirmação fica registrada com horário e responsável. Você pode seguir sem perder o contexto.</div>
            </div>
          </div>
        </div>
      </div>
    </Shell>
  );
}