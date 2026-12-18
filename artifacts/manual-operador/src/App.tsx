const BASE = import.meta.env.BASE_URL;
const img = (name: string) => `${BASE}screenshots/${name}`;

function PrintBtn() {
  return (
    <button
      onClick={() => window.print()}
      style={{
        position: "fixed",
        top: 20,
        right: 24,
        zIndex: 9999,
        background: "#1a2e5a",
        color: "#fff",
        border: "none",
        borderRadius: 8,
        padding: "10px 20px",
        fontFamily: "Inter, sans-serif",
        fontSize: 14,
        fontWeight: 600,
        cursor: "pointer",
        boxShadow: "0 2px 12px rgba(0,0,0,0.18)",
      }}
      className="no-print"
    >
      🖨 Exportar PDF
    </button>
  );
}

function Cover() {
  return (
    <section className="cover page-break">
      <div className="cover-inner">
        <div className="cover-badge">BREY Finance · Backoffice</div>
        <h1 className="cover-title">Manual do Operador</h1>
        <p className="cover-sub">Guia de uso do sistema de administração do fundo BREY</p>
        <div className="cover-meta">
          <span>Versão 1.1</span>
          <span>·</span>
          <span>Junho 2026</span>
          <span>·</span>
          <span>Demo pública</span>
        </div>
        <div className="cover-warning">
          Manual de referência da demonstração pública do BREY Backoffice (todos os dados são fictícios).
        </div>
      </div>
    </section>
  );
}

function TOC() {
  const items = [
    { n: "1", t: "Visão geral do sistema" },
    { n: "2", t: "Primeiros passos — selecionar o produto" },
    { n: "3", t: "Rotina diária — Fechamento de cota" },
    { n: "4", t: "Aportes recebidos" },
    { n: "5", t: "Resgates recebidos" },
    { n: "6", t: "Exceções Operacionais" },
    { n: "7", t: "Planejamento de Liquidez" },
    { n: "8", t: "Resgates a Pagar" },
    { n: "9", t: "Posições dos cotistas" },
    { n: "10", t: "Receita BREY" },
    { n: "11", t: "NAV do dia" },
    { n: "12", t: "Dúvidas frequentes e erros comuns" },
    { n: "13", t: "Carteira" },
    { n: "14", t: "Histórico de cotas" },
  ];
  return (
    <section className="section page-break">
      <h2 className="section-title">Sumário</h2>
      <ol className="toc-list">
        {items.map((i) => (
          <li key={i.n} className="toc-item">
            <span className="toc-num">{i.n}.</span>
            <span className="toc-text">{i.t}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Section({
  num,
  title,
  children,
  breakBefore = false,
}: {
  num: string;
  title: string;
  children: React.ReactNode;
  breakBefore?: boolean;
}) {
  return (
    <section className={`section${breakBefore ? " page-break" : ""}`}>
      <h2 className="section-title">
        <span className="section-num">{num}</span> {title}
      </h2>
      {children}
    </section>
  );
}

function Step({
  n,
  children,
}: {
  n: number;
  children: React.ReactNode;
}) {
  return (
    <div className="step">
      <div className="step-num">{n}</div>
      <div className="step-body">{children}</div>
    </div>
  );
}

function Screenshot({
  caption,
  alt,
}: {
  src?: string;
  caption: string;
  alt: string;
}) {
  return (
    <figure className="screenshot" style={{ padding: "18px 20px", background: "#f8fafc", border: "1px dashed #cbd5e1", borderRadius: 8 }}>
      <div style={{ fontWeight: 600, color: "#1a2e5a", fontSize: 13, marginBottom: 4 }}>
        Tela de referência (demo): {alt}
      </div>
      <figcaption style={{ marginTop: 0 }}>{caption}</figcaption>
    </figure>
  );
}

function Callout({
  type = "info",
  children,
}: {
  type?: "info" | "warn" | "tip";
  children: React.ReactNode;
}) {
  const icons = { info: "ℹ", warn: "⚠", tip: "✓" };
  return (
    <div className={`callout callout-${type}`}>
      <span className="callout-icon">{icons[type]}</span>
      <span>{children}</span>
    </div>
  );
}

function StatusBadge({ label, color }: { label: string; color: string }) {
  return (
    <span
      style={{
        display: "inline-block",
        background: color,
        color: "#fff",
        borderRadius: 4,
        padding: "2px 8px",
        fontSize: 12,
        fontWeight: 600,
        marginRight: 6,
        verticalAlign: "middle",
      }}
    >
      {label}
    </span>
  );
}

export default function App() {
  return (
    <div className="doc">
      <PrintBtn />
      <Cover />
      <TOC />

      {/* ── 1. Visão geral ── */}
      <Section num="1" title="Visão geral do sistema" breakBefore>
        <p>
          O <strong>Backoffice BREY</strong> é o sistema interno de administração do fundo. Ele
          registra todos os eventos (aportes e resgates), executa o fechamento diário da cota,
          controla as posições dos cotistas e gerencia o pagamento de resgates.
        </p>
        <p>O sistema está organizado em quatro áreas principais:</p>
        <table className="info-table">
          <thead>
            <tr>
              <th>Área</th>
              <th>Para que serve</th>
              <th>Frequência de uso</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Operação diária</strong></td>
              <td>Executar o fechamento de cota e ver o NAV do dia</td>
              <td>Todo dia útil</td>
            </tr>
            <tr>
              <td><strong>Aportes & Resgates</strong></td>
              <td>Acompanhar entradas e saídas de dinheiro do fundo</td>
              <td>Conforme movimentações chegam</td>
            </tr>
            <tr>
              <td><strong>Patrimônio</strong></td>
              <td>Posições de cotistas, histórico de cotas, carteira e Receita BREY</td>
              <td>Consulta periódica</td>
            </tr>
            <tr>
              <td><strong>Configurações</strong></td>
              <td>Preços de mercado, calendário de negociação, eventos FX Partner e log de auditoria</td>
              <td>Ocasional</td>
            </tr>
          </tbody>
        </table>
        <Screenshot
          src={img("manual-dashboard.jpg")}
          alt="Tela de visão geral"
          caption="Figura 1 — Tela inicial: visão geral com cota, NAV e fechamentos recentes"
        />
      </Section>

      {/* ── 2. Primeiros passos ── */}
      <Section num="2" title="Primeiros passos — selecionar o produto" breakBefore>
        <p>
          Antes de qualquer operação, você precisa garantir que o <strong>produto correto</strong>{" "}
          está selecionado no topo da barra lateral esquerda.
        </p>
        <Step n={1}>
          Ao entrar no sistema, localize o <strong>seletor de produto</strong> no canto superior
          esquerdo, logo abaixo do logo BREY.
        </Step>
        <Step n={2}>
          Clique no menu e escolha o produto BREY que você vai operar. Todas as telas e dados
          mostrados a partir daí pertencem a esse produto.
        </Step>
        <Callout type="warn">
          Se o seletor mostrar "nenhum produto", entre em contato com o suporte técnico para
          configurar o produto e o saldo de abertura.
        </Callout>
      </Section>

      {/* ── 3. Fechamento ── */}
      <Section num="3" title="Rotina diária — Fechamento de cota" breakBefore>
        <p>
          O fechamento de cota é a operação mais importante da rotina diária. Ele calcula o valor
          oficial da cota daquele dia útil, emite cotas para aportes cotizados, queima cotas de
          resgates e provisiona a taxa de administração.
        </p>
        <Callout type="warn">
          O fechamento deve ser executado <strong>uma vez por dia útil</strong>, sempre com a data
          correta. Uma data errada gera um fechamento que precisará ser desfeito manualmente.
        </Callout>

        <h3 className="subsection">Passo a passo</h3>
        <Step n={1}>
          No menu lateral, clique em <strong>Operação diária → Fechamento de cota</strong>.
        </Step>
        <Step n={2}>
          No campo <strong>Data de fechamento</strong>, selecione a data do dia útil que será
          fechado. Use o formato <code>dd/mm/aaaa</code>.
        </Step>
        <Step n={3}>
          No campo <strong>Operador responsável</strong>, preencha seu nome ou identificador
          (ficará gravado no log de auditoria).
        </Step>
        <Step n={4}>
          Clique em <strong>Carregar entradas e prosseguir</strong>. O sistema vai buscar todos
          os eventos do dia e mostrar um resumo (Passo 2).
        </Step>
        <Step n={5}>
          Revise o resumo de entradas: preços de ativos, aportes e resgates que serão processados.
          Se estiver correto, clique em <strong>Rodar simulação (dry-run)</strong>.
        </Step>
        <Step n={6}>
          O sistema roda os cálculos sem salvar (Passo 3). Você verá a cota calculada, NAV e
          demais valores. Se tudo estiver certo, clique em <strong>Confirmar fechamento</strong>.
        </Step>
        <Step n={7}>
          Na tela de confirmação (Passo 4), o fechamento está salvo. A cota oficial do dia estará
          disponível em toda a plataforma.
        </Step>

        <Screenshot
          src={img("manual-fechamento.jpg")}
          alt="Tela de fechamento de cota"
          caption="Figura 2 — Passo 1 do fechamento: selecione a data e o operador responsável"
        />

        <Callout type="info">
          O sistema roda em duas etapas: primeiro uma <strong>simulação</strong> (sem persistir
          dados) e depois a <strong>confirmação</strong> real. Você sempre tem a chance de revisar
          antes de confirmar.
        </Callout>

        <h3 className="subsection">O que o fechamento processa</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>O que acontece</th>
              <th>Detalhe</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Cota oficial calculada</td>
              <td>Baseada no NAV econômico pré-batch dividido pelas cotas em circulação</td>
            </tr>
            <tr>
              <td>Emissão de cotas (aportes)</td>
              <td>Aportes cuja data de cotização é este dia recebem cotas ao preço oficial</td>
            </tr>
            <tr>
              <td>Queima de cotas (resgates)</td>
              <td>Resgates cujas cotas são cotizadas hoje têm suas cotas queimadas</td>
            </tr>
            <tr>
              <td>Passivo de resgate criado</td>
              <td>O valor em BRL a ser pago ao cotista fica registrado como passivo</td>
            </tr>
            <tr>
              <td>Provisão de taxa</td>
              <td>A taxa de administração do dia é provisionada no NAV</td>
            </tr>
          </tbody>
        </table>
      </Section>

      {/* ── 4. Aportes ── */}
      <Section num="4" title="Aportes recebidos" breakBefore>
        <p>
          A tela de <strong>Aportes recebidos</strong> mostra todos os pedidos de aporte que
          chegaram via FX Partner. Cada aporte fica "aguardando cotização" até que o fechamento do
          dia de cotização seja executado.
        </p>
        <Screenshot
          src={img("manual-aportes.jpg")}
          alt="Tela de aportes"
          caption="Figura 3 — Lista de aportes com status, cota usada e data de cotização"
        />
        <h3 className="subsection">Significado dos status</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>O que significa</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><StatusBadge label="aguardando cotização" color="#b97700" /></td>
              <td>O fechamento do dia de cotização ainda não foi executado</td>
            </tr>
            <tr>
              <td><StatusBadge label="cotizado" color="#1a7a3a" /></td>
              <td>Cotas já foram emitidas — o cotista está no fundo</td>
            </tr>
          </tbody>
        </table>
        <Callout type="tip">
          Use o filtro no canto superior direito para ver apenas aportes em um status específico.
          Clique em <strong>Trilha</strong> para ver o histórico de auditoria de cada aporte.
        </Callout>
      </Section>

      {/* ── 5. Resgates ── */}
      <Section num="5" title="Resgates recebidos" breakBefore>
        <p>
          A tela de <strong>Resgates recebidos</strong> lista todos os pedidos de resgate. O
          sistema bloqueia as cotas no momento do recebimento e as queima apenas após a
          cotização oficial.
        </p>
        <Screenshot
          src={img("manual-resgates.jpg")}
          alt="Tela de resgates"
          caption="Figura 4 — Lista de resgates com status, cotas solicitadas e valor a pagar"
        />
        <h3 className="subsection">Ciclo de vida de um resgate</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>O que significa</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><StatusBadge label="recebido" color="#1a2e5a" /></td>
              <td>Pedido registrado; cotas bloqueadas no livro-razão</td>
            </tr>
            <tr>
              <td><StatusBadge label="bloqueado" color="#666" /></td>
              <td>Aguardando cotização (fechamento do dia de cotização)</td>
            </tr>
            <tr>
              <td><StatusBadge label="cotizado" color="#b97700" /></td>
              <td>Cotas queimadas; passivo BRL criado; aguardando pagamento</td>
            </tr>
            <tr>
              <td><StatusBadge label="a pagar" color="#1a5e8a" /></td>
              <td>Valor BRL definido; pronto para ir para a fila de pagamento</td>
            </tr>
            <tr>
              <td><StatusBadge label="pago" color="#1a7a3a" /></td>
              <td>Dinheiro enviado ao cotista via FX Partner</td>
            </tr>
            <tr>
              <td><StatusBadge label="cancelado" color="#8a1a1a" /></td>
              <td>Resgate cancelado antes da cotização (não gera passivo)</td>
            </tr>
          </tbody>
        </table>
        <Callout type="warn">
          O cancelamento de um resgate só é permitido <strong>antes</strong> da cotização (status
          "recebido" ou "cotas bloqueadas"). Após cotizado, o passivo já foi criado e não pode
          ser revertido pelo sistema.
        </Callout>
      </Section>

      {/* ── 6. Exceções Operacionais ── */}
      <Section num="6" title="Exceções Operacionais" breakBefore>
        <p>
          Quando um evento de aporte ou resgate chega via FX Partner com uma{" "}
          <strong>data de cotização já fechada</strong> (fechamento do dia já realizado), o sistema
          não pode processá-lo automaticamente. Ele é encaminhado para esta fila de análise manual.
        </p>
        <p>
          Acesse em <strong>Aportes & Resgates → Exceções Operacionais</strong>.
        </p>
        <Screenshot
          src={img("manual-excecoes-operacionais.jpg")}
          alt="Tela de Exceções Operacionais"
          caption="Figura 5 — Lista de exceções operacionais com filtros por status e tipo de evento"
        />

        <h3 className="subsection">Status possíveis</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>O que significa</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><StatusBadge label="Aguardando análise" color="#b97700" /></td>
              <td>Exceção criada; nenhuma decisão foi tomada ainda</td>
            </tr>
            <tr>
              <td><StatusBadge label="Aprovada" color="#1a7a3a" /></td>
              <td>Administrador aprovou o evento para ser cotizado no próximo fechamento disponível</td>
            </tr>
            <tr>
              <td><StatusBadge label="Rejeitada" color="#8a1a1a" /></td>
              <td>Evento rejeitado — não será processado; cotista deve reenviar se necessário</td>
            </tr>
            <tr>
              <td><StatusBadge label="Escalonada" color="#1a2e5a" /></td>
              <td>Caso requer reprocessamento especial pela equipe técnica</td>
            </tr>
          </tbody>
        </table>

        <h3 className="subsection">Como resolver uma exceção</h3>
        <Step n={1}>
          Clique na linha da exceção na tabela para abrir o painel de detalhes.
        </Step>
        <Step n={2}>
          Revise o evento: tipo (aporte ou resgate), cotista, valor, data original de cotização e
          data sugerida para a nova cotização.
        </Step>
        <Step n={3}>
          Escolha uma ação: <strong>Aprovar para próxima cotização</strong>, <strong>Rejeitar</strong>{" "}
          ou <strong>Escalonar para reprocessamento</strong>. Informe o motivo no campo de justificativa.
        </Step>
        <Step n={4}>
          Após a aprovação, o evento entrará automaticamente no próximo fechamento de cota na data
          sugerida. Você pode acompanhar o resultado na tela de Aportes ou Resgates recebidos.
        </Step>

        <Callout type="warn">
          Exceções aprovadas só entram no fechamento se a data sugerida for um dia útil ainda não
          fechado. Verifique o calendário antes de aprovar.
        </Callout>
        <Callout type="info">
          Use os filtros de status e tipo (aporte / resgate) no topo da tela para localizar rapidamente
          os casos pendentes.
        </Callout>
      </Section>

      {/* ── 7. Liquidez ── */}
      <Section num="7" title="Planejamento de Liquidez" breakBefore>
        <p>
          O <strong>Planejamento de Liquidez</strong> é a tela central para decidir como o fundo
          vai honrar os resgates pendentes. Ela mostra quanto dinheiro está disponível em caixa e
          quanto ainda falta cobrir.
        </p>
        <Screenshot
          src={img("manual-liquidez.jpg")}
          alt="Tela de planejamento de liquidez"
          caption="Figura 6 — Planejamento de Liquidez com cards de resumo e tabela de resgates pendentes"
        />

        <h3 className="subsection">Cards de resumo (topo da tela)</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>Card</th>
              <th>O que mostra</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Resgates estimados</strong></td>
              <td>Total estimado em BRL de todos os resgates pendentes</td>
            </tr>
            <tr>
              <td><strong>Caixa operacional livre</strong></td>
              <td>Dinheiro em conta corrente disponível para pagamentos</td>
            </tr>
            <tr>
              <td><strong>Aportes pendentes disponíveis</strong></td>
              <td>
                Dinheiro de aportes ainda não cotizados que pode ser usado como "ponte" para
                pagar resgates antes de vender ativos
              </td>
            </tr>
            <tr>
              <td><strong>Venda necessária de LFTS11</strong></td>
              <td>
                Quanto precisa ser vendido em ativos para cobrir resgates que o caixa não
                consegue honrar
              </td>
            </tr>
          </tbody>
        </table>

        <h3 className="subsection">Linhas da tabela</h3>
        <p>
          Cada linha representa um resgate pendente. Clique em qualquer linha para abrir o
          <strong> modal de detalhes</strong>, que mostra:
        </p>
        <ul className="doc-list">
          <li>Identificação do cotista</li>
          <li>Datas de solicitação, cotização e pagamento esperado</li>
          <li>Valor estimado do resgate em BRL</li>
          <li>Decomposição de caixa: quanto do caixa livre cobre, quanto precisa de ponte</li>
          <li>Cálculo de liquidez e explicação do planejamento</li>
        </ul>

        <Callout type="info">
          As estimativas são baseadas na <strong>última cota oficial</strong> e no{" "}
          <strong>último preço conhecido do LFTS11</strong>. Elas não alteram cota, NAV nem
          posições — servem apenas para planejamento operacional.
        </Callout>

        <h3 className="subsection">Ponte de liquidez (uso de aporte pendente)</h3>
        <p>
          Quando há aportes ainda não cotizados (dinheiro já na conta mas ainda não virou cota),
          o sistema permite alocar esse dinheiro como <em>ponte</em> para cobrir um resgate. Isso
          evita a venda antecipada de ativos. Para alocar uma ponte:
        </p>
        <Step n={1}>Clique na linha do resgate na tabela.</Step>
        <Step n={2}>No modal de detalhes, vá até a seção <strong>Ponte de Liquidez</strong>.</Step>
        <Step n={3}>Selecione o aporte pendente disponível e o valor a alocar.</Step>
        <Step n={4}>Confirme. O sistema registra a alocação e atualiza os cards de resumo.</Step>
      </Section>

      {/* ── 8. Resgates a pagar ── */}
      <Section num="8" title="Resgates a Pagar" breakBefore>
        <p>
          Após o fechamento que cotiza um resgate, o passivo BRL aparece na tela de{" "}
          <strong>Resgates a Pagar</strong>. É daqui que o pagamento é enviado via FX Partner.
        </p>
        <Screenshot
          src={img("manual-resgates-pagar.jpg")}
          alt="Tela de resgates a pagar"
          caption="Figura 7 — Lista de passivos de resgate com status do passivo e do pagamento"
        />
        <h3 className="subsection">Status do pagamento</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>Status do pagamento</th>
              <th>O que significa</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><StatusBadge label="Pronto para envio" color="#1a5e8a" /></td>
              <td>O valor está definido. Clique em "Ver payout" para iniciar o envio</td>
            </tr>
            <tr>
              <td><StatusBadge label="Enviado" color="#b97700" /></td>
              <td>Pagamento enviado ao FX Partner; aguardando liquidação</td>
            </tr>
            <tr>
              <td><StatusBadge label="Liquidado" color="#1a7a3a" /></td>
              <td>Dinheiro confirmado na conta do cotista</td>
            </tr>
          </tbody>
        </table>
        <Callout type="tip">
          Use o botão <strong>Exportar CSV</strong> para baixar a lista de passivos para
          conciliação bancária.
        </Callout>
      </Section>

      {/* ── 9. Posições ── */}
      <Section num="9" title="Posições dos cotistas" breakBefore>
        <p>
          A tela de <strong>Posições</strong> mostra um snapshot de quantas cotas cada cotista
          possui, incluindo cotas bloqueadas (de resgates em andamento) e disponíveis.
        </p>
        <Screenshot
          src={img("manual-posicoes.jpg")}
          alt="Tela de posições"
          caption="Figura 8 — Posições dos cotistas: cotas totais, bloqueadas e disponíveis"
        />
        <Callout type="info">
          O snapshot é <strong>derivado do livro-razão</strong> de cotas — não é um número
          arbitrário. Clique em <strong>Ver movimentos</strong> para ver o histórico completo
          de emissões, queimas e bloqueios de um cotista.
        </Callout>
        <p>
          Você pode pesquisar por nome, CPF ou ID FX Partner usando a caixa de busca. O botão{" "}
          <strong>Exportar CSV</strong> gera uma planilha com todas as posições.
        </p>
      </Section>

      {/* ── 10. Receita BREY ── */}
      <Section num="10" title="Receita BREY" breakBefore>
        <p>
          A tela de <strong>Receita BREY</strong> consolida tudo sobre a taxa de administração do
          fundo: quanto já foi provisionado, quanto foi pago, saldo a pagar e o histórico diário
          completo. Acesse em <strong>Patrimônio → Receita BREY</strong>.
        </p>
        <Screenshot
          src={img("manual-receita-brey.jpg")}
          alt="Tela de Receita BREY"
          caption="Figura 9 — Receita BREY: cards de resumo, tabela histórica e histórico de pagamentos"
        />

        <h3 className="subsection">Cards de resumo (topo da tela)</h3>
        <table className="info-table">
          <thead>
            <tr>
              <th>Card</th>
              <th>O que mostra</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Total provisionado</strong></td>
              <td>Soma de todas as provisões diárias realizadas até hoje</td>
            </tr>
            <tr>
              <td><strong>Total pago</strong></td>
              <td>Soma de todos os pagamentos de taxa já registrados</td>
            </tr>
            <tr>
              <td><strong>Saldo a pagar</strong></td>
              <td>Diferença entre o total provisionado e o total pago — valor correntemente devido à BREY</td>
            </tr>
            <tr>
              <td><strong>Acumulado no mês</strong></td>
              <td>Total provisionado no mês corrente</td>
            </tr>
          </tbody>
        </table>

        <h3 className="subsection">Histórico diário de provisões</h3>
        <p>
          A tabela central mostra uma linha por <strong>dia útil fechado</strong>, com as seguintes
          colunas:
        </p>
        <table className="info-table">
          <thead>
            <tr>
              <th>Coluna</th>
              <th>O que mostra</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Data útil</strong></td>
              <td>Data do fechamento de cota que gerou a provisão</td>
            </tr>
            <tr>
              <td><strong>NAV econômico</strong></td>
              <td>NAV oficial pós-batch do fundo naquele dia (base de cálculo da taxa)</td>
            </tr>
            <tr>
              <td><strong>Provisionado no dia</strong></td>
              <td>Valor da taxa de administração provisionado especificamente naquele dia útil</td>
            </tr>
            <tr>
              <td><strong>Taxa BREY a pagar</strong></td>
              <td>
                Saldo acumulado de taxa a pagar até aquela data (provisões acumuladas menos
                pagamentos realizados até ali). Reflete o quanto a BREY era credora naquele momento.
              </td>
            </tr>
            <tr>
              <td><strong>NAV antes da Taxa BREY</strong></td>
              <td>
                NAV econômico recalculado <em>sem</em> o desconto acumulado das provisões de taxa —
                representa o patrimônio bruto do fundo antes da remuneração da gestora. Use este
                número para calcular rentabilidade do cotista descontada de taxa.
                <br />
                <span style={{ fontSize: 12, color: "#666" }}>
                  ⓘ Passe o cursor sobre o cabeçalho da coluna para ver a fórmula exata.
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        <Callout type="info">
          Todos os valores da tabela são calculados pelo servidor. Não há arredondamentos nem
          estimativas no front-end — os números são os mesmos usados no fechamento oficial.
        </Callout>

        <h3 className="subsection">Exportar para planilha</h3>
        <p>
          Clique em <strong>Exportar CSV</strong> (canto superior direito da tabela) para baixar o
          histórico completo em formato CSV. As colunas exportadas são: <code>business_date</code>,{" "}
          <code>economic_nav</code>, <code>provisioned_today</code>,{" "}
          <code>fee_payable_as_of_date</code>, <code>nav_before_brey_fee</code> e{" "}
          <code>closing_id</code>.
        </p>

        <h3 className="subsection">Registrar pagamento de taxa</h3>
        <p>
          A seção <strong>Histórico de pagamentos</strong> (abaixo da tabela de provisões) lista
          todos os pagamentos de taxa já efetuados. Para registrar um novo pagamento:
        </p>
        <Step n={1}>Clique em <strong>Registrar pagamento</strong>.</Step>
        <Step n={2}>
          Preencha a data de pagamento, o valor pago (em BRL), a conta de caixa de origem e um
          identificador de submissão único.
        </Step>
        <Step n={3}>Confirme. O pagamento é registrado e o saldo a pagar é atualizado imediatamente.</Step>
        <Callout type="warn">
          O registro de pagamento é permitido apenas para operadores com perfil <strong>admin</strong>.
          Viewers não têm acesso ao formulário.
        </Callout>
      </Section>

      {/* ── 11. NAV ── */}
      <Section num="11" title="NAV do dia" breakBefore>
        <p>
          A tela de <strong>NAV do dia</strong> mostra duas visões complementares do mesmo
          fechamento: a <em>carteira física</em> e o <em>NAV econômico</em>.
        </p>
        <Screenshot
          src={img("manual-nav.jpg")}
          alt="Tela de NAV"
          caption="Figura 10 — NAV do dia: carteira física (esquerda) e NAV econômico (direita)"
        />
        <table className="info-table">
          <thead>
            <tr>
              <th>Visão</th>
              <th>O que mostra</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Carteira física</strong></td>
              <td>
                O que o fundo literalmente possui: saldo em conta corrente, ativos (LFTS11) e
                investimentos em trânsito — marcados pelo preço de fechamento do dia
              </td>
            </tr>
            <tr>
              <td><strong>NAV econômico</strong></td>
              <td>
                Todas as linhas do breakdown: o que entra e o que sai do NAV oficial, com
                indicação de "incluída no NAV" ou "excluída" e o motivo de cada exclusão
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          Os quatro números do topo são os mais importantes:
        </p>
        <ul className="doc-list">
          <li><strong>NAV econômico pré-batch</strong> — antes de processar aportes e resgates do dia</li>
          <li><strong>NAV econômico pós-batch</strong> — depois de emitir/queimar cotas do dia</li>
          <li><strong>Cota oficial</strong> — o preço da cota daquele dia</li>
          <li><strong>Provisão de taxa do dia</strong> — quanto foi provisionado de taxa de administração</li>
        </ul>
      </Section>

      {/* ── 12. FAQ ── */}
      <Section num="12" title="Dúvidas frequentes e erros comuns" breakBefore>
        <div className="faq">
          <div className="faq-item">
            <p className="faq-q">Por que o fechamento está bloqueado?</p>
            <p className="faq-a">
              O sistema valida algumas condições antes de fechar: preço do LFTS11 cadastrado para
              o dia, saldo de abertura configurado e calendário marcando o dia como dia útil. Veja
              a mensagem de erro na tela — ela indica exatamente qual validação está faltando.
            </p>
          </div>
          <div className="faq-item">
            <p className="faq-q">Um resgate não aparece no Planejamento de Liquidez.</p>
            <p className="faq-a">
              O Planejamento só mostra resgates com status <em>recebido, bloqueado, cotizado</em>{" "}
              ou <em>passivo criado</em>. Resgates já pagos ou cancelados ficam ocultos
              intencionalmente. Verifique o status na tela de Resgates recebidos.
            </p>
          </div>
          <div className="faq-item">
            <p className="faq-q">Preciso cancelar um resgate. Como faço?</p>
            <p className="faq-a">
              Vá em <strong>Resgates recebidos</strong>, localize o resgate com status{" "}
              <em>recebido</em> ou <em>cotas bloqueadas</em>, e use o botão de cancelar. Após
              a cotização, o cancelamento não é mais possível pelo sistema.
            </p>
          </div>
          <div className="faq-item">
            <p className="faq-q">O campo "Usuário" na tabela de aportes/resgates aparece como "sem cadastro".</p>
            <p className="faq-a">
              Isso significa que o ID FX Partner do cotista ainda não foi vinculado a um cadastro
              completo (nome, CPF). Os cálculos funcionam normalmente — apenas a exibição do
              nome fica como fallback.
            </p>
          </div>
          <div className="faq-item">
            <p className="faq-q">Como registro um novo aporte ou resgate manualmente?</p>
            <p className="faq-a">
              Os eventos chegam automaticamente via integração com o FX Partner. Para registro
              manual em situações excepcionais, vá em <strong>Configurações → Eventos FX Partner</strong>{" "}
              e use o formulário de cadastro. Documente o motivo no campo "rationale".
            </p>
          </div>
          <div className="faq-item">
            <p className="faq-q">O que é o "Carregar / atualizar demo de QA"?</p>
            <p className="faq-a">
              É um botão de teste que carrega dados fictícios para demonstração. Ignore-o em
              operação real — ele é usado apenas pela equipe técnica durante homologação.
            </p>
          </div>
        </div>

        <div style={{ marginTop: 48, borderTop: "1px solid #ddd", paddingTop: 24 }}>
          <p style={{ color: "#888", fontSize: 13, textAlign: "center" }}>
            BREY Demo · Manual do Operador · v1.1 · Demo pública
          </p>
        </div>
      </Section>
    </div>
  );
}

      {/* ── 13. Carteira ── */}
      <Section num="13" title="Carteira" breakBefore>
        <p>
          A tela de <strong>Carteira</strong> mostra a posição física do produto: saldos em contas
          de caixa, ativos em custódia e o histórico de negócios registrados. Acesse em{" "}
          <strong>Patrimônio → Carteira</strong>.
        </p>
        <Screenshot
          src={img("manual-carteira.jpg")}
          alt="Tela de Carteira"
          caption="Figura 11 — Carteira: contas de caixa, posições de ativos e negócios registrados"
        />

        <h3 className="subsection">Contas de caixa</h3>
        <p>
          A primeira tabela mostra todas as contas de caixa do produto com nome, tipo (operacional,
          resgate, aporte pendente, etc.) e saldo atual. O saldo vem diretamente do backend e
          reflete transferências e movimentações de caixa registradas no sistema.
        </p>
        <Callout type="info">
          Clique em <strong>Transferir entre contas</strong> para mover caixa de uma conta para
          outra do mesmo produto. A transferência não altera NAV, cota nem posições — apenas
          redistribui o caixa internamente.
        </Callout>

        <h3 className="subsection">Posições de ativos</h3>
        <p>
          A segunda tabela lista os ativos em carteira (ex: LFTS11), mostrando quantidade, custo
          médio, último preço de fechamento conhecido e a data desse preço. O último preço é
          atualizado automaticamente quando um fechamento é executado com preço de mercado
          cadastrado para o dia.
        </p>

        <h3 className="subsection">Negócios registrados</h3>
        <p>
          A terceira tabela mostra todas as operações de compra e venda registradas manualmente
          via botão <strong>Registrar negócio</strong>. Cada linha contém:
        </p>
        <ul className="doc-list">
          <li>Data do pregão (data útil)</li>
          <li>Ticker do ativo</li>
          <li>Operação (compra ou venda)</li>
          <li>Quantidade, preço unitário bruto, corretagem</li>
          <li>Taxas B3, emolumentos, ISS/outras, taxa de depositária</li>
          <li>Número da nota de corretagem (referência)</li>
        </ul>
        <Callout type="warn">
          O formulário de registro de negócio inclui um campo de <strong>conferência</strong>: preencha
          o líquido total da nota de corretagem para que o sistema compare com o cálculo próprio.
          Se houver divergência, revise os campos antes de confirmar.
        </Callout>
        <Callout type="info">
          Use o campo <strong>Financiamento por aporte pendente</strong> (compras apenas) para
          vincular o custo da operação a um aporte ainda não cotizado. O caixa residual permanece
          excluído do NAV até a cotização do aporte selecionado.
        </Callout>
      </Section>

      {/* ── 14. Histórico de cotas ── */}
      <Section num="14" title="Histórico de cotas" breakBefore>
        <p>
          A tela de <strong>Histórico de cotas</strong> exibe o valor oficial da cota em cada
          fechamento, junto com o NAV econômico pós-batch e o total de cotas em circulação. Acesse
          em <strong>Patrimônio → Histórico de cotas</strong>.
        </p>
        <Screenshot
          src={img("manual-cota-history.jpg")}
          alt="Tela de Histórico de cotas"
          caption="Figura 12 — Histórico de cotas: gráfico de evolução e tabela completa com exportação CSV"
        />

        <h3 className="subsection">Gráfico de evolução</h3>
        <p>
          O gráfico no topo mostra a evolução da cota oficial ao longo do tempo, com eixo X em
          datas e eixo Y em valor da cota. Os rótulos do eixo Y são formatados com duas casas
          decimais e vírgula como separador decimal (ex: <code>99,81</code>, <code>101,59</code>).
        </p>
        <Callout type="info">
          Os dados do gráfico mantêm a precisão completa; apenas a <strong>apresentação visual</strong>{" "}
          dos rótulos do eixo Y é simplificada. A tabela e o CSV exportado preservam a precisão
          original completa.
        </Callout>

        <h3 className="subsection">Tabela de histórico</h3>
        <p>Cada linha representa um fechamento de cota com as colunas:</p>
        <table className="info-table">
          <thead>
            <tr>
              <th>Coluna</th>
              <th>O que mostra</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Data útil</strong></td>
              <td>Data do fechamento</td>
            </tr>
            <tr>
              <td><strong>Valor da cota</strong></td>
              <td>Cota oficial calculada pelo engine naquele dia (precisão completa)</td>
            </tr>
            <tr>
              <td><strong>NAV econômico pós-batch</strong></td>
              <td>NAV oficial após processar aportes e resgates do dia</td>
            </tr>
            <tr>
              <td><strong>Cotas em circulação (pós-batch)</strong></td>
              <td>Total de cotas emitidas menos queimadas até aquele fechamento</td>
            </tr>
          </tbody>
        </table>
        <p>
          Clique em <strong>Abrir fechamento</strong> em qualquer linha para navegar diretamente
          para a tela de detalhes daquele fechamento específico.
        </p>

        <h3 className="subsection">Exportar CSV</h3>
        <p>
          O botão <strong>Exportar CSV</strong> no canto superior direito baixa o histórico completo
          com as colunas: <code>business_date</code>, <code>cota_value</code>,{" "}
          <code>post_batch_economic_nav</code> e <code>units_outstanding_after_batch</code>.
        </p>
      </Section>
