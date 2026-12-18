import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type Portfolio, type TradeRow } from "@/lib/api";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import { translateCashAccountKind, translateCashAccountName, translateTradeSide } from "@/lib/i18n";
import { useMe } from "@/lib/useMe";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

type PendingInvestment = {
  id: string;
  fxPartnerUserId: string;
  brlAmount: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  externalEventId: string;
};

export default function PortfolioPage() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const { data: me } = useMe();
  const isAdmin = me?.role === "admin";

  const [data, setData] = useState<Portfolio | null>(null);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [showTradeForm, setShowTradeForm] = useState(false);
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [editTrade, setEditTrade] = useState<TradeRow | null>(null);

  useEffect(() => {
    api.get<Portfolio>(`/portfolio?productId=${productId}`).then(setData).catch((e: unknown) => setErr(friendlyError(e)));
    api.get<{ items: TradeRow[] }>(`/trades?productId=${productId}`).then((r) => setTrades(r.items)).catch(() => setTrades([]));
  }, [productId, reload]);

  function closeAll() {
    setShowTradeForm(false);
    setShowTransferForm(false);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Carteira</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="btn"
            onClick={() => { closeAll(); setShowTransferForm((v) => !v); }}
          >
            {showTransferForm ? "Fechar transferência" : "Transferir entre contas"}
          </button>
          <button
            className="btn btn-primary"
            onClick={() => { closeAll(); setShowTradeForm((v) => !v); }}
          >
            {showTradeForm ? "Fechar formulário" : "Registrar negócio"}
          </button>
        </div>
      </div>

      <div className="banner banner-info">
        Posição física do produto: saldos por conta de caixa e ativos em carteira,
        com a quantidade atual e o último preço de fechamento conhecido. Os valores
        vêm do backend; cálculos no navegador são apenas estimativas (ex: prévia de edição).
      </div>

      {showTransferForm && data && (
        <CashTransferForm
          productId={productId}
          cashAccounts={data.cashAccounts}
          onCreated={() => { setShowTransferForm(false); setReload((n) => n + 1); }}
        />
      )}

      {showTradeForm && (
        <ManualTradeForm
          productId={productId}
          onCreated={() => { setShowTradeForm(false); setReload((n) => n + 1); }}
        />
      )}

      {err && <div className="banner">{err}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div className="panel">
          <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
            <h2 className="h2">Contas de caixa</h2>
          </div>
          <table className="data">
            <thead>
              <tr><th>Conta</th><th>Tipo</th><th className="num">Saldo</th></tr>
            </thead>
            <tbody>
              {data?.cashAccounts.map((c) => (
                <tr key={c.id}>
                  <td>{translateCashAccountName(c.name)}</td>
                  <td><span className="tag tag-muted">{translateCashAccountKind(c.kind)}</span></td>
                  <td className="num">{fmtMoney(c.currentBalance)}</td>
                </tr>
              ))}
              {data && data.cashAccounts.length === 0 && (
                <tr><td colSpan={3} className="muted" style={{ padding: 20, textAlign: "center" }}>Sem contas.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="panel">
          <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
            <h2 className="h2">Posições de ativos</h2>
          </div>
          <table className="data">
            <thead>
              <tr>
                <th>Ticker</th>
                <th className="num">Quantidade</th>
                <th className="num">Custo médio</th>
                <th className="num">Último preço</th>
                <th>Data preço</th>
              </tr>
            </thead>
            <tbody>
              {data?.assetPositions.map((a) => (
                <tr key={a.ticker}>
                  <td className="mono">{a.ticker}</td>
                  <td className="num">{fmtNumber(a.quantity)}</td>
                  <td className="num">{fmtNumber(a.avgCost)}</td>
                  <td className="num">{fmtNumber(a.latestPrice)}</td>
                  <td className="mono">{fmtDate(a.latestPriceDate)}</td>
                </tr>
              ))}
              {data && data.assetPositions.length === 0 && (
                <tr><td colSpan={5} className="muted" style={{ padding: 20, textAlign: "center" }}>Sem ativos.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <h2 className="h2">Negócios registrados ({trades.length})</h2>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Data pregão</th>
              <th>Ticker</th>
              <th>Operação</th>
              <th className="num">Quantidade</th>
              <th className="num">Preço unitário bruto</th>
              <th className="num">Corretagem</th>
              <th className="num">Taxas B3</th>
              <th className="num">Emolumentos</th>
              <th className="num">ISS / outras</th>
              <th className="num">Depositária</th>
              <th>Nr. nota</th>
              <th style={{ width: 70 }}>Ações</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((t) => (
              <tr key={t.id}>
                <td className="mono">{fmtDate(t.tradeBusinessDate)}</td>
                <td className="mono">{t.ticker}</td>
                <td>
                  <span className={`tag ${t.side === "buy" ? "tag-included" : "tag-warn"}`}>
                    {translateTradeSide(t.side)}
                  </span>
                </td>
                <td className="num">{fmtNumber(t.quantity)}</td>
                <td className="num">{fmtNumber(t.grossPrice)}</td>
                <td className="num">{fmtMoney(t.brokerage)}</td>
                <td className="num">{fmtMoney(t.b3Fees)}</td>
                <td className="num">{fmtMoney(t.emoluments ?? 0)}</td>
                <td className="num">{fmtMoney(t.taxes ?? 0)}</td>
                <td className="num">{fmtMoney(t.depositoryFees ?? 0)}</td>
                <td className="mono" style={{ fontSize: 11 }}>{t.brokerageNoteRef ?? "—"}</td>
                <td>
                  <EditTradeButton trade={t} isAdmin={isAdmin} onClick={() => setEditTrade(t)} />
                </td>
              </tr>
            ))}
            {trades.length === 0 && (
              <tr><td colSpan={12} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Sem negócios registrados.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editTrade && data && (
        <EditTradeModal
          trade={editTrade}
          portfolio={data}
          onClose={() => setEditTrade(null)}
          onSuccess={() => { setEditTrade(null); setReload((n) => n + 1); }}
        />
      )}
    </div>
  );
}

function EditTradeButton({ trade, isAdmin, onClick }: { trade: TradeRow; isAdmin: boolean; onClick: () => void }) {
  let disabled = false;
  let tooltip = "";

  if (!isAdmin) {
    disabled = true;
    tooltip = "Apenas administradores podem editar custos de negócios.";
  } else if (!trade.canEdit) {
    disabled = true;
    tooltip = trade.editBlockedReason || "Edição bloqueada pelo sistema.";
  }

  const btn = (
    <button
      className="btn"
      style={{ padding: "4px 8px", fontSize: 11, pointerEvents: disabled ? "none" : "auto", opacity: disabled ? 0.45 : 1 }}
      disabled={disabled}
      onClick={onClick}
    >
      Editar
    </button>
  );

  if (disabled) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <span style={{ display: "inline-block", cursor: "not-allowed" }}>
              {btn}
            </span>
          </TooltipTrigger>
          <TooltipContent side="left">
            <p>{tooltip}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return btn;
}

function EditTradeModal({
  trade,
  portfolio,
  onClose,
  onSuccess,
}: {
  trade: TradeRow;
  portfolio: Portfolio;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [brokerage, setBrokerage] = useState(trade.brokerage);
  const [b3Fees, setB3Fees] = useState(trade.b3Fees);
  const [emoluments, setEmoluments] = useState(trade.emoluments);
  const [taxes, setTaxes] = useState(trade.taxes);
  const [depositoryFees, setDepositoryFees] = useState(trade.depositoryFees);
  const [irrf, setIrrf] = useState(trade.irrf);
  const [brokerageNoteRef, setBrokerageNoteRef] = useState(trade.brokerageNoteRef ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const n = (v: string) => parseFloat(v.replace(",", ".")) || 0;

  const oldCosts = n(trade.brokerage) + n(trade.b3Fees) + n(trade.emoluments) + n(trade.taxes) + n(trade.depositoryFees);
  const newCosts = n(brokerage) + n(b3Fees) + n(emoluments) + n(taxes) + n(depositoryFees);
  const delta = newCosts - oldCosts;
  const pendingCashAdjustment = n(trade.pendingBrokerCashAdjustment);
  const editCashAdjustment =
    -delta - (trade.side === "sell" ? n(irrf) - n(trade.irrf) : 0);
  const cashAdjustment = pendingCashAdjustment + editCashAdjustment;

  const position = portfolio.assetPositions.find((p) => p.ticker === trade.ticker);
  const positionQty = position ? n(position.quantity) : 0;
  const currentAvgCost = position ? n(position.avgCost) : 0;
  const newAvgCost = positionQty > 0 ? currentAvgCost + delta / positionQty : currentAvgCost;

  const brokerAccount = portfolio.cashAccounts.find((c) => c.name === "Broker");
  const currentBrokerBalance = brokerAccount ? n(brokerAccount.currentBalance) : 0;
  const newBrokerBalance = currentBrokerBalance + cashAdjustment;
  const moneyInputs = [
    brokerage,
    b3Fees,
    emoluments,
    taxes,
    depositoryFees,
    ...(trade.side === "sell" ? [irrf] : []),
  ];
  const moneyInputsValid = moneyInputs.every((value) =>
    /^\d+(?:[.,]\d{1,2})?$/.test(value.trim()),
  );

  async function submit() {
    if (!reason.trim()) {
      setErr("Motivo da edição é obrigatório.");
      return;
    }
    if (!moneyInputsValid) {
      setErr("Informe os custos com no máximo duas casas decimais.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const norm = (v: string) => v.replace(",", ".");
      const body: {
        reason: string;
        brokerage: string;
        b3Fees: string;
        emoluments: string;
        taxes: string;
        depositoryFees: string;
        brokerageNoteRef: string | null;
        irrf?: string;
      } = {
        reason: reason.trim(),
        brokerage: norm(brokerage),
        b3Fees: norm(b3Fees),
        emoluments: norm(emoluments),
        taxes: norm(taxes),
        depositoryFees: norm(depositoryFees),
        brokerageNoteRef: brokerageNoteRef.trim() || null,
      };
      if (trade.side === "sell") {
        body.irrf = norm(irrf);
      }
      await api.patch(`/trades/${trade.id}`, body);
      onSuccess();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={true} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[700px]">
        <DialogHeader>
          <DialogTitle>Editar Custos do Negócio</DialogTitle>
          <DialogDescription>
            Alterar as taxas e despesas afeta o custo médio da posição e o saldo da conta Broker.
          </DialogDescription>
        </DialogHeader>

        <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 4 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Taxa B3 (BRL)">
              <input className="input" value={b3Fees} onChange={(e) => setB3Fees(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Emolumentos (BRL)">
              <input className="input" value={emoluments} onChange={(e) => setEmoluments(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Corretagem (BRL)">
              <input className="input" value={brokerage} onChange={(e) => setBrokerage(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="ISS / Outras (BRL)">
              <input className="input" value={taxes} onChange={(e) => setTaxes(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Depositária (BRL)">
              <input className="input" value={depositoryFees} onChange={(e) => setDepositoryFees(e.target.value)} inputMode="decimal" />
            </Field>
            {trade.side === "sell" && (
              <Field label="IRRF (BRL)">
                <input className="input" value={irrf} onChange={(e) => setIrrf(e.target.value)} inputMode="decimal" />
              </Field>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Nr. Nota de Corretagem *">
              <input className="input" value={brokerageNoteRef} onChange={(e) => setBrokerageNoteRef(e.target.value)} placeholder="Ex: 29275861" />
            </Field>
            <Field label="Motivo da edição *">
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex: Correção de nota" />
            </Field>
          </div>

          <div className="panel panel-pad" style={{ background: "var(--panel-alt)", fontSize: 12, marginTop: 8 }}>
             <div style={{ fontWeight: 600, marginBottom: 8, color: "var(--muted)" }}>PRÉVIA ESTIMADA</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <span className="muted">Custo Total (sem IRRF):</span>{" "}
                <span style={{ textDecoration: "line-through" }}>{fmtMoney(oldCosts)}</span>{" "}
                → <strong>{fmtMoney(newCosts)}</strong>{" "}
                <span style={{ color: delta > 0 ? "var(--bad)" : delta < 0 ? "var(--good, #16a34a)" : "inherit" }}>
                  ({delta > 0 ? "+" : ""}{fmtMoney(delta)})
                </span>
              </div>
              {position && (
                <div>
                  <span className="muted">Custo Médio ({trade.ticker}):</span>{" "}
                  <span style={{ textDecoration: "line-through" }}>{fmtNumber(currentAvgCost.toString())}</span>{" "}
                  → <strong>{fmtNumber(newAvgCost.toString())}</strong>
                </div>
              )}
              {brokerAccount && (
                <div>
                  <span className="muted">Saldo Conta Broker:</span>{" "}
                  <span style={{ textDecoration: "line-through" }}>{fmtMoney(currentBrokerBalance)}</span>{" "}
                  → <strong>{fmtMoney(newBrokerBalance)}</strong>
                </div>
              )}
            </div>
            <div className="muted" style={{ marginTop: 8, fontSize: 11 }}>
               O backend confirmará o recálculo sob lock transacional antes de salvar.
            </div>
          </div>

          {err && <div className="banner" style={{ color: "var(--bad)", borderColor: "var(--bad)", background: "#fdf2f2" }}>{err}</div>}
        </div>

        <DialogFooter style={{ marginTop: 8 }}>
          <button className="btn" onClick={onClose} disabled={busy}>Cancelar</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !reason.trim() || !moneyInputsValid}>
            {busy ? "Salvando..." : "Salvar alterações"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// CashTransferForm
// ---------------------------------------------------------------------------
function CashTransferForm({
  productId,
  cashAccounts,
  onCreated,
}: {
  productId: string;
  cashAccounts: Portfolio["cashAccounts"];
  onCreated: () => void;
}) {
  const [fromId, setFromId] = useState(cashAccounts[0]?.id ?? "");
  const [toId, setToId] = useState(cashAccounts[1]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [businessDate, setBusinessDate] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const fromAcct = cashAccounts.find((c) => c.id === fromId);
  const n = (v: string) => parseFloat(v.replace(",", ".")) || 0;
  const amtNum = n(amount);
  const fromBalance = parseFloat(fromAcct?.currentBalance ?? "0");
  const balanceOk = amtNum > 0 && amtNum <= fromBalance;
  const balanceBad = amtNum > 0 && amtNum > fromBalance;

  async function submit() {
    if (fromId === toId) { setErr("Conta de origem e destino devem ser diferentes"); return; }
    setBusy(true);
    setErr(null);
    try {
      await api.post("/cash-transfers", {
        productId,
        fromAccountId: fromId,
        toAccountId: toId,
        amount: amount.replace(",", "."),
        businessDate,
        description: description || null,
      });
      onCreated();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel panel-pad" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 className="h2">Transferir entre contas</h2>
        <p className="muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
          Move caixa entre contas do mesmo produto. Não altera NAV, cota, cotas emitidas nem posições.
          O total de caixa do produto permanece inalterado.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        <Field label="Conta de origem">
          <select className="select" value={fromId} onChange={(e) => setFromId(e.target.value)}>
            {cashAccounts.map((c) => (
              <option key={c.id} value={c.id}>
                {translateCashAccountName(c.name)} — {fmtMoney(c.currentBalance)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Conta de destino">
          <select className="select" value={toId} onChange={(e) => setToId(e.target.value)}>
            {cashAccounts.map((c) => (
              <option key={c.id} value={c.id}>
                {translateCashAccountName(c.name)} — {fmtMoney(c.currentBalance)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Valor (BRL)" hint="Deve ser ≤ saldo da conta de origem">
          <input
            className="input"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="ex: 2602,70"
            style={balanceBad ? { borderColor: "var(--bad)" } : balanceOk ? { borderColor: "var(--good, #16a34a)" } : undefined}
          />
          {balanceBad && (
            <span style={{ fontSize: 10, color: "var(--bad)" }}>
              Excede o saldo disponível ({fmtMoney(fromBalance.toFixed(2))})
            </span>
          )}
        </Field>
        <Field label="Data da transferência">
          <input
            className="input"
            type="date"
            value={businessDate}
            onChange={(e) => setBusinessDate(e.target.value)}
          />
        </Field>
        <Field label="Descrição / referência" hint="Opcional" style={{ gridColumn: "span 2" }}>
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="ex: Transferência para cobertura de compra LFTS11"
          />
        </Field>
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button
          className="btn btn-primary"
          onClick={submit}
          disabled={busy || !amount || !businessDate || !fromId || !toId || balanceBad}
        >
          {busy ? "Transferindo…" : "Confirmar transferência"}
        </button>
        {err && <span className="muted" style={{ color: "var(--bad)" }}>{err}</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ManualTradeForm
// ---------------------------------------------------------------------------
function ManualTradeForm({ productId, onCreated }: { productId: string; onCreated: () => void }) {
  const [ticker, setTicker] = useState("LFTS11");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [quantity, setQuantity] = useState("");
  const [grossPrice, setGrossPrice] = useState("");
  const [b3Fees, setB3Fees] = useState("0");
  const [emoluments, setEmoluments] = useState("0");
  const [brokerage, setBrokerage] = useState("0");
  const [taxes, setTaxes] = useState("0");
  const [depositoryFees, setDepositoryFees] = useState("0");
  const [irrf, setIrrf] = useState("0");
  const [tradeBusinessDate, setTradeBusinessDate] = useState("");
  const [brokerageNoteRef, setBrokerageNoteRef] = useState("");
  const [noteLiquid, setNoteLiquid] = useState("");
  const [fundedByPendingInvestmentId, setFundedByPendingInvestmentId] = useState<string>("");
  const [pendingInvestments, setPendingInvestments] = useState<PendingInvestment[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ items: PendingInvestment[] }>(`/pending-investments?productId=${productId}`)
      .then((r) => setPendingInvestments(r.items))
      .catch(() => setPendingInvestments([]));
  }, [productId]);

  const n = (v: string) => parseFloat(v.replace(",", ".")) || 0;

  const qty = n(quantity);
  const price = n(grossPrice);
  const grossTotal = qty * price;
  const totalFees =
    n(b3Fees) + n(emoluments) + n(brokerage) + n(taxes) + n(depositoryFees) +
    (side === "sell" ? n(irrf) : 0);
  const computed = grossTotal + totalFees;
  const entered = n(noteLiquid);
  const hasConference = noteLiquid.trim() !== "";
  const conferenceOk = hasConference && Math.abs(computed - entered) < 0.02;
  const conferenceBad = hasConference && !conferenceOk;

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const norm = (v: string) => v.replace(",", ".");
      await api.post("/trades", {
        productId,
        ticker,
        side,
        quantity: norm(quantity),
        grossPrice: norm(grossPrice),
        brokerage: norm(brokerage),
        b3Fees: norm(b3Fees),
        emoluments: norm(emoluments),
        taxes: norm(taxes),
        depositoryFees: norm(depositoryFees),
        irrf: side === "sell" ? norm(irrf) : "0",
        tradeBusinessDate,
        brokerageNoteRef: brokerageNoteRef || null,
        fundedByPendingInvestmentId: fundedByPendingInvestmentId || null,
      });
      onCreated();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel panel-pad" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h2 className="h2">Registrar negócio manual</h2>
        <p className="muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
          Preencha os valores exatamente como aparecem na nota de corretagem. O backend calcula o
          custo líquido e atualiza a posição — cálculos exibidos são apenas prévias.
        </p>
      </div>

      <SectionLabel>Dados do negócio</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        <Field label="Data pregão (data útil)">
          <input className="input" type="date" value={tradeBusinessDate} onChange={(e) => setTradeBusinessDate(e.target.value)} />
        </Field>
        <Field label="Ticker">
          <input className="input" value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} />
        </Field>
        <Field label="Operação (C/V)">
          <select className="select" value={side} onChange={(e) => setSide(e.target.value as "buy" | "sell")}>
            <option value="buy">Compra</option>
            <option value="sell">Venda</option>
          </select>
        </Field>
        <Field label="Quantidade">
          <input className="input" value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="decimal" placeholder="ex: 17" />
        </Field>
        <Field label="Preço unitário bruto (BRL)" style={{ gridColumn: "span 2" }}>
          <input className="input" value={grossPrice} onChange={(e) => setGrossPrice(e.target.value)} inputMode="decimal" placeholder="ex: 148,14" />
        </Field>
        {grossTotal > 0 && (
          <div style={{ gridColumn: "span 2", display: "flex", alignItems: "flex-end", paddingBottom: 2 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              Valor bruto da operação: <strong style={{ color: "var(--fg)" }}>{fmtMoney(grossTotal.toFixed(2))}</strong>
            </span>
          </div>
        )}
      </div>

      <SectionLabel>Taxas e despesas da nota (Resumo Financeiro)</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        <Field label="Taxa de liquidação / CCP — B3 (BRL)" hint="Seção CBLC da nota">
          <input className="input" value={b3Fees} onChange={(e) => setB3Fees(e.target.value)} inputMode="decimal" placeholder="ex: 0,56" />
        </Field>
        <Field label="Emolumentos — Bovespa (BRL)" hint="Seção Bolsa da nota">
          <input className="input" value={emoluments} onChange={(e) => setEmoluments(e.target.value)} inputMode="decimal" placeholder="ex: 0,12" />
        </Field>
        <Field label="Corretagem (BRL)" hint="Seção Corretagem / Despesas">
          <input className="input" value={brokerage} onChange={(e) => setBrokerage(e.target.value)} inputMode="decimal" placeholder="ex: 4,50" />
        </Field>
        <Field label="ISS e outras despesas (BRL)" hint="ISS sobre corretagem">
          <input className="input" value={taxes} onChange={(e) => setTaxes(e.target.value)} inputMode="decimal" placeholder="ex: 0,46" />
        </Field>
        <Field label="Taxa de Transferência de Ativos — Depositária (BRL)" hint="Seção Depositária da nota">
          <input className="input" value={depositoryFees} onChange={(e) => setDepositoryFees(e.target.value)} inputMode="decimal" placeholder="ex: 0,06" />
        </Field>
        {side === "sell" && (
          <Field label="IRRF retido na venda (BRL)" hint="I.R.R.F. s/ operações da nota">
            <input className="input" value={irrf} onChange={(e) => setIrrf(e.target.value)} inputMode="decimal" placeholder="ex: 0,00" />
          </Field>
        )}
      </div>

      {side === "buy" && pendingInvestments.length > 0 && (
        <>
          <SectionLabel>Financiamento por aporte pendente (opcional)</SectionLabel>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
            <Field
              label="Aporte que financia este negócio"
              hint="Vincula o custo da operação ao caixa pendente do aporte. O resíduo permanece excluído do NAV até a cotização."
              style={{ gridColumn: "span 2" }}
            >
              <select
                className="select"
                value={fundedByPendingInvestmentId}
                onChange={(e) => setFundedByPendingInvestmentId(e.target.value)}
              >
                <option value="">— Não vinculado —</option>
                {pendingInvestments.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.externalEventId} · {inv.fxPartnerUserId} · R$ {fmtNumber(inv.brlAmount)} · solicitação {fmtDate(inv.requestBusinessDate)} · cotiza {fmtDate(inv.cotizationBusinessDate)}
                  </option>
                ))}
              </select>
            </Field>
            {fundedByPendingInvestmentId && (
              <div style={{ gridColumn: "span 2", display: "flex", alignItems: "flex-end", paddingBottom: 2 }}>
                <span className="muted" style={{ fontSize: 11 }}>
                  O custo do negócio será alocado como exclusão pendente. O caixa residual permanece
                  excluído do NAV pré-batch até a cotização do aporte selecionado.
                </span>
              </div>
            )}
          </div>
        </>
      )}

      <SectionLabel>Conferência</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        <Field label="Nr. nota de corretagem" hint="ex: 29275861">
          <input className="input" value={brokerageNoteRef} onChange={(e) => setBrokerageNoteRef(e.target.value)} placeholder="ex: 29275861" />
        </Field>
        <Field
          label="Líquido total da nota (conferência)"
          hint="Campo 'Líquido para DD/MM' da nota — usado só para conferir"
        >
          <input
            className="input"
            value={noteLiquid}
            onChange={(e) => setNoteLiquid(e.target.value)}
            inputMode="decimal"
            placeholder="ex: 2524,08"
            style={conferenceBad ? { borderColor: "var(--bad)" } : conferenceOk ? { borderColor: "var(--good, #16a34a)" } : undefined}
          />
        </Field>
        <div style={{ gridColumn: "span 2", display: "flex", alignItems: "flex-end", paddingBottom: 2 }}>
          <ConferenceDisplay
            computed={computed}
            entered={entered}
            hasConference={hasConference}
            conferenceOk={conferenceOk}
            conferenceBad={conferenceBad}
            hasInputs={qty > 0 && price > 0}
          />
        </div>
      </div>

      <div className="banner banner-info" style={{ fontSize: 12, margin: 0 }}>
        <strong>Ordem dos lançamentos:</strong> registre as operações na sequência cronológica dos
        fechamentos. Não lance operações de D+1 antes de fechar D — o engine lê a carteira atual e
        uma operação futura contamina o snapshot do dia anterior. Operações em datas já fechadas
        são bloqueadas pelo sistema.
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button
          className="btn btn-primary"
          onClick={submit}
          disabled={busy || !quantity || !grossPrice || !tradeBusinessDate}
        >
          {busy ? "Enviando…" : "Registrar negócio"}
        </button>
        {err && <span className="muted" style={{ color: "var(--bad)" }}>{err}</span>}
      </div>
    </div>
  );
}

function ConferenceDisplay({
  computed, entered, hasConference, conferenceOk, conferenceBad, hasInputs,
}: {
  computed: number;
  entered: number;
  hasConference: boolean;
  conferenceOk: boolean;
  conferenceBad: boolean;
  hasInputs: boolean;
}) {
  if (!hasInputs) return null;
  return (
    <div style={{ fontSize: 12, lineHeight: 1.6 }}>
      <span className="muted">Calculado pelo sistema: </span>
      <strong>{fmtMoney(computed.toFixed(2))}</strong>
      {hasConference && (
        <>
          {" "}
          {conferenceOk && (
            <span style={{ color: "var(--good, #16a34a)", fontWeight: 600 }}>✓ bate com a nota</span>
          )}
          {conferenceBad && (
            <span style={{ color: "var(--bad)", fontWeight: 600 }}>
              ✗ divergência de {fmtMoney(Math.abs(computed - entered).toFixed(2))} — revise os campos
            </span>
          )}
        </>
      )}
      {!hasConference && (
        <span className="muted"> — informe o líquido da nota para conferir</span>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      fontSize: 11,
      fontWeight: 600,
      letterSpacing: "0.07em",
      textTransform: "uppercase",
      color: "var(--muted)",
      borderBottom: "1px solid var(--border)",
      paddingBottom: 4,
    }}>
      {children}
    </div>
  );
}

function Field({
  label, hint, children, style,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 3, ...style }}>
      <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}>{label}</span>
      {hint && <span style={{ fontSize: 10, color: "var(--muted)", opacity: 0.7, marginTop: -1 }}>{hint}</span>}
      {children}
    </label>
  );
}
