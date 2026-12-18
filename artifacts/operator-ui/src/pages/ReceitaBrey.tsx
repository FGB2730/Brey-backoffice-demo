import { useEffect, useMemo, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, csvUrl, type CashAccountRow } from "@/lib/api";
import { useMe } from "@/lib/useMe";
import { fmtDate, fmtDateTimeBR, fmtMoney } from "@/lib/format";

// ---------- Types ----------------------------------------------------------
type FeeSummary = {
  productId: string;
  totalProvisioned: string;
  totalPaid: string;
  unpaidBalance: string;
  acumuladoMes: string;
  lastProvision: {
    businessDate: string;
    baseNav: string;
    dailyRate: string;
    provisionAmount: string;
  } | null;
};

type FeeHistoryRow = {
  businessDate: string;
  economicNav: string;
  provisionedToday: string;
  feePayableAsOfDate: string;
  navBeforeBreyFee: string;
  closingId?: string;
};

type FeePayment = {
  id: string;
  businessDate: string;
  paidAt: string;
  amount: string;
  cashAccountId: string | null;
  cashAccountName: string | null;
  note: string | null;
  createdBy: string | null;
  clientSubmissionId: string;
};

// ---------- Page -----------------------------------------------------------
export default function ReceitaBreyPage() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [summary, setSummary] = useState<FeeSummary | null>(null);
  const [history, setHistory] = useState<FeeHistoryRow[]>([]);
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [accounts, setAccounts] = useState<CashAccountRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { data: me } = useMe();
  const role = me?.role ?? "viewer";
  const [highlightId, setHighlightId] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    Promise.all([
      api.get<FeeSummary>(`/fee/summary?productId=${productId}`),
      api.get<{ items: FeeHistoryRow[] }>(`/fee/history?productId=${productId}`),
      api.get<{ items: FeePayment[] }>(`/fee/payments?productId=${productId}`),
      api.get<{ items: CashAccountRow[] }>(`/cash/accounts?productId=${productId}`),
    ])
      .then(([s, h, pay, ac]) => {
        setSummary(s);
        setHistory(h.items);
        setPayments(pay.items);
        setAccounts(ac.items);
      })
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, reload]);

  // clear highlight after 4s
  useEffect(() => {
    if (!highlightId) return;
    const t = setTimeout(() => setHighlightId(null), 4000);
    return () => clearTimeout(t);
  }, [highlightId]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div>
        <h1 className="h1" style={{ margin: 0 }}>Receita BREY / Taxa BREY</h1>
      </div>

      <div className="banner banner-info">
        A retirada da Taxa BREY <strong>não reduz a cota novamente</strong>. A cota já foi
        impactada pela provisão diária no fechamento. Esta página apenas materializa,
        em caixa, a receita que a BREY já apurou.
      </div>

      {err && <div className="banner">{err}</div>}

      {/* Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12 }}>
        <Card
          title="Provisão do último fechamento"
          value={fmtMoney(summary?.lastProvision?.provisionAmount ?? null)}
          sub={
            summary?.lastProvision
              ? `Data útil ${fmtDate(summary.lastProvision.businessDate)} · NAV base ${fmtMoney(
                  summary.lastProvision.baseNav,
                )}`
              : "—"
          }
        />
        <Card
          title="Receita BREY provisionada no mês"
          value={fmtMoney(summary?.acumuladoMes ?? null)}
        />
        <Card
          title="Receita BREY provisionada total"
          value={fmtMoney(summary?.totalProvisioned ?? null)}
        />
        <Card
          title="Taxa BREY a pagar"
          value={fmtMoney(summary?.unpaidBalance ?? null)}
          sub="Disponível para retirada sem impactar a cota novamente."
          highlight
        />
        <Card
          title="Total já pago à BREY"
          value={fmtMoney(summary?.totalPaid ?? null)}
        />
      </div>

      {/* Accounting bridge */}
      <div
        className="panel panel-pad"
        style={{ background: "#1b1d2c", color: "#f4f5fa", borderColor: "#2a2d40" }}
      >
        <h2 className="h2" style={{ margin: 0, marginBottom: 8, color: "#ffffff" }}>
          Ponte contábil
        </h2>
        <div style={{ fontSize: 13, lineHeight: 1.7, color: "#e7e9f3" }}>
          <div style={{ display: "grid", gridTemplateColumns: "auto auto", gap: "4px 12px", maxWidth: 520 }}>
            <span style={{ color: "#d4d7e6" }}>Taxa BREY provisionada</span>
            <span style={{ fontWeight: 700, color: "#ffffff", textAlign: "right" }}>
              {fmtMoney(summary?.totalProvisioned ?? null)}
            </span>
            <span style={{ color: "#d4d7e6" }}>− Taxa BREY já retirada/paga</span>
            <span style={{ fontWeight: 700, color: "#ffffff", textAlign: "right" }}>
              {fmtMoney(summary?.totalPaid ?? null)}
            </span>
            <span style={{ color: "#ffffff", fontWeight: 700, borderTop: "1px solid #3a3e55", paddingTop: 4 }}>
              = Taxa BREY a pagar
            </span>
            <span style={{ fontWeight: 800, color: "#7cdba0", textAlign: "right", borderTop: "1px solid #3a3e55", paddingTop: 4 }}>
              {fmtMoney(summary?.unpaidBalance ?? null)}
            </span>
          </div>
          <div style={{ marginTop: 12, color: "#e7e9f3" }}>
            Na retirada: <strong style={{ color: "#ffffff" }}>caixa físico ↓</strong>,{" "}
            <strong style={{ color: "#ffffff" }}>Taxa BREY a pagar ↓</strong> no mesmo valor, e{" "}
            <strong style={{ color: "#ffffff" }}>a cota não muda</strong>. O pagamento apenas liquida
            um passivo já provisionado; não cria nova despesa.
          </div>
        </div>
      </div>

      {/* Withdrawal form */}
      <WithdrawForm
        productId={productId}
        role={role}
        accounts={accounts}
        unpaidBalance={summary?.unpaidBalance ?? "0"}
        onSuccess={(paymentId) => {
          if (paymentId) setHighlightId(paymentId);
          setReload((n) => n + 1);
        }}
      />

      {/* Payments history */}
      <div className="panel">
        <div
          className="panel-pad"
          style={{
            borderBottom: "1px solid var(--border)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <h2 className="h2">Histórico de retiradas/pagamentos</h2>
          <a
            className="btn"
            href={csvUrl(`/fee/payments?productId=${productId}`)}
            target="_blank"
            rel="noreferrer"
          >
            Exportar CSV
          </a>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Data útil</th>
              <th>Criado em</th>
              <th className="num">Valor</th>
              <th>Conta debitada</th>
              <th>Operador</th>
              <th>Observação</th>
              <th>Status</th>
              <th>ID submissão</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => {
              const isNew = p.id === highlightId;
              return (
                <tr
                  key={p.id}
                  style={
                    isNew
                      ? { background: "#1f3a26", transition: "background 1s ease-out" }
                      : undefined
                  }
                >
                  <td>{fmtDate(p.businessDate)}</td>
                  <td>{fmtDateTimeBR(p.paidAt)}</td>
                  <td className="num">{fmtMoney(p.amount)}</td>
                  <td>{p.cashAccountName ?? "—"}</td>
                  <td>{p.createdBy ?? "—"}</td>
                  <td>{p.note ?? "—"}</td>
                  <td>
                    <span className="tag tag-muted">Registrado</span>
                  </td>
                  <td>
                    <SubmissionIdCell id={p.clientSubmissionId} />
                  </td>
                </tr>
              );
            })}
            {payments.length === 0 && (
              <tr>
                <td colSpan={8} className="muted" style={{ padding: 20, textAlign: "center" }}>
                  Nenhuma retirada registrada ainda.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Provisions history — new columns */}
      <div className="panel">
        <div
          className="panel-pad"
          style={{
            borderBottom: "1px solid var(--border)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
          }}
        >
          <div>
            <h2 className="h2" style={{ margin: 0 }}>Histórico de provisões diárias</h2>
            <p
              className="muted"
              style={{ margin: "6px 0 0", fontSize: 11, maxWidth: 640, lineHeight: 1.5 }}
            >
              O <strong>NAV antes da Taxa BREY</strong> corresponde ao NAV econômico acrescido do
              saldo da Taxa BREY ainda não retirado. Outros passivos ou exclusões podem gerar
              diferenças em relação ao patrimônio físico total.
            </p>
          </div>
          <a
            className="btn"
            href={csvUrl(`/fee/history?productId=${productId}`)}
            target="_blank"
            rel="noreferrer"
            style={{ flexShrink: 0 }}
          >
            Exportar CSV
          </a>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="data" style={{ minWidth: 700 }}>
            <thead>
              <tr>
                <th>Data útil</th>
                <th className="num">NAV econômico</th>
                <th className="num">Provisionado no dia</th>
                <th className="num">Taxa BREY a pagar</th>
                <th
                  className="num"
                  title="NAV econômico acrescido do saldo da Taxa BREY ainda não retirado. Outros passivos ou exclusões podem gerar diferenças em relação ao patrimônio físico total."
                  style={{ cursor: "help" }}
                >
                  NAV antes da Taxa BREY ⓘ
                </th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.businessDate}>
                  <td>{fmtDate(row.businessDate)}</td>
                  <td className="num">{fmtMoney(row.economicNav)}</td>
                  <td className="num">{fmtMoney(row.provisionedToday)}</td>
                  <td className="num">{fmtMoney(row.feePayableAsOfDate)}</td>
                  <td className="num">{fmtMoney(row.navBeforeBreyFee)}</td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted" style={{ padding: 20, textAlign: "center" }}>
                    Ainda não há provisões de Taxa BREY. Execute um fechamento de cota para
                    iniciar o histórico.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Card({
  title,
  value,
  sub,
  highlight,
}: {
  title: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}) {
  return (
    <div
      className="panel panel-pad"
      style={
        highlight
          ? { borderColor: "#7cdba0", borderWidth: 2, background: "#f4fbf6" }
          : undefined
      }
    >
      <div className="sb-label" style={{ marginBottom: 4 }}>{title}</div>
      <div style={{ fontSize: highlight ? 22 : 20, fontWeight: highlight ? 700 : 600 }}>
        {value}
      </div>
      {sub && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

function SubmissionIdCell({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };
  return (
    <span
      title={id}
      style={{ fontFamily: "monospace", fontSize: 11, display: "inline-flex", gap: 6, alignItems: "center" }}
    >
      {id.slice(0, 8)}…
      <button
        type="button"
        onClick={copy}
        className="btn"
        style={{ padding: "1px 6px", fontSize: 10 }}
        title="Copiar ID completo"
      >
        {copied ? "Copiado" : "Copiar"}
      </button>
    </span>
  );
}

// ---------- Withdrawal form ------------------------------------------------
function newSubmissionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const r = () => Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0");
  return `${r()}${r()}-${r()}-${r()}-${r()}-${r()}${r()}${r()}`;
}

function todayInBrasilia(): string {
  const now = new Date();
  const shifted = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function WithdrawForm({
  productId,
  role,
  accounts,
  unpaidBalance,
  onSuccess,
}: {
  productId: string;
  role: string;
  accounts: CashAccountRow[];
  unpaidBalance: string;
  onSuccess: (paymentId?: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState<string>("");
  const [businessDate, setBusinessDate] = useState<string>(todayInBrasilia());
  const [note, setNote] = useState("");
  const [submissionId, setSubmissionId] = useState<string>(() => newSubmissionId());
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // default-select first account
  useEffect(() => {
    if (!accountId && accounts.length > 0) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === accountId),
    [accounts, accountId],
  );

  const amountNum = Number(amount.replace(",", ".")) || 0;
  const unpaidNum = Number(unpaidBalance) || 0;
  const balanceNum = selectedAccount ? Number(selectedAccount.currentBalance) : 0;
  const exceedsPayable = amountNum > unpaidNum && amount !== "";
  const exceedsBalance = amountNum > balanceNum && amount !== "" && selectedAccount != null;
  const isAdmin = role === "admin";
  const nothingToPay = unpaidNum <= 0;

  const submit = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api.post<{
        ok: boolean;
        duplicate: boolean;
        payment: { id: string; amount: string };
        unpaidBalanceAfter: string;
      }>(
        "/fee/payments",
        {
          productId,
          amount,
          cashAccountId: accountId,
          clientSubmissionId: submissionId,
          businessDate,
          note: note.trim() || null,
          acknowledgedCashShortfall: ack,
        },
      );
      if (r.duplicate) {
        setMsg("Submissão já registrada anteriormente (idempotência). Nada novo gravado.");
      } else {
        setMsg(`Retirada registrada (${fmtMoney(r.payment.amount)}). Taxa BREY a pagar agora: ${fmtMoney(r.unpaidBalanceAfter)}.`);
      }
      setAmount("");
      setNote("");
      setAck(false);
      setSubmissionId(newSubmissionId());
      onSuccess(r.duplicate ? undefined : r.payment.id);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const canSubmit =
    isAdmin &&
    !busy &&
    !nothingToPay &&
    amount !== "" &&
    amountNum > 0 &&
    !exceedsPayable &&
    accountId !== "" &&
    (!exceedsBalance || ack);

  return (
    <div className="panel">
      <div
        className="panel-pad"
        style={{
          borderBottom: "1px solid var(--border)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
        }}
      >
        <div>
          <h2 className="h2">Registrar retirada da Taxa BREY</h2>
          {!isAdmin && (
            <p className="muted" style={{ margin: "6px 0 0" }}>
              Somente administradores podem registrar retiradas da Taxa BREY.
            </p>
          )}
          {isAdmin && nothingToPay && (
            <p className="muted" style={{ margin: "6px 0 0" }}>
              Não há saldo disponível para retirada no momento.
            </p>
          )}
        </div>
      </div>
      <div className="panel-pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <Field label="Valor (R$)">
            <input
              className="select"
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={!isAdmin || nothingToPay}
              placeholder="0,00"
            />
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
              Saldo a pagar disponível: {fmtMoney(unpaidBalance)}
            </div>
          </Field>
          <Field label="Conta de caixa">
            <select
              className="select"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              disabled={!isAdmin || nothingToPay}
            >
              {accounts.length === 0 && <option value="">— sem contas —</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({fmtMoney(a.currentBalance)})
                </option>
              ))}
            </select>
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
              Saldo atual: {selectedAccount ? fmtMoney(selectedAccount.currentBalance) : "—"}
            </div>
          </Field>
          <Field label="Data útil">
            <input
              className="select"
              type="date"
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value)}
              disabled={!isAdmin || nothingToPay}
            />
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
              Exibida como {fmtDate(businessDate)} (Brasília)
            </div>
          </Field>
        </div>
        <Field label="Observação (opcional)">
          <input
            className="select"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={!isAdmin || nothingToPay}
            placeholder="Ex.: transferência de receita BREY"
          />
        </Field>

        {exceedsPayable && (
          <div className="banner">
            Valor solicitado ({fmtMoney(amount)}) excede o saldo da Taxa BREY a pagar
            ({fmtMoney(unpaidBalance)}). Reduza o valor.
          </div>
        )}

        {exceedsBalance && !exceedsPayable && (
          <div className="banner" style={{ background: "#3a2e10", color: "#ffd479", borderColor: "#7a6210" }}>
            Aviso: o valor solicitado é maior que o saldo da conta selecionada
            ({fmtMoney(selectedAccount?.currentBalance ?? "0")}). A retirada deixará a conta negativa.
            <label style={{ display: "block", marginTop: 8 }}>
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />{" "}
              Entendo que o valor solicitado é maior que o saldo da conta selecionada.
            </label>
          </div>
        )}

        {msg && (
          <div
            className="banner banner-info"
            style={{ background: "#143a23", color: "#bff5d0", borderColor: "#2d6b46" }}
          >
            ✓ {msg}
          </div>
        )}
        {err && <div className="banner">{err}</div>}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <button
            className="btn btn-primary"
            disabled={!canSubmit}
            onClick={submit}
            title={
              !isAdmin
                ? "Apenas admin"
                : nothingToPay
                  ? "Sem saldo a pagar"
                  : exceedsPayable
                    ? "Valor excede o saldo a pagar"
                    : exceedsBalance && !ack
                      ? "Confirme o aviso de saldo insuficiente"
                      : ""
            }
          >
            {busy ? "Registrando…" : "Registrar retirada"}
          </button>
          <div className="muted" style={{ fontSize: 10, fontFamily: "monospace", textAlign: "right" }}>
            ID de submissão (idempotência): <code>{submissionId}</code>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="sb-label">{label}</span>
      {children}
    </label>
  );
}
