import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, csvUrl, type CashAccountRow } from "@/lib/api";
import { fmtDate, fmtDateTimeBR, fmtMoney } from "@/lib/format";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Payout = {
  id: string;
  productId: string;
  redemptionPayableId: string;
  fxPartnerUserId: string;
  brlAmount: string;
  status: string;
  expectedPaymentBusinessDate: string;
  externalRef: string | null;
  cashAccountId: string | null;
  cashMovementId: string | null;
  actualPaidAt: string | null;
  actualPaidBusinessDate: string | null;
  reconciledAt: string | null;
  failedReason: string | null;
  cancelledReason: string | null;
  statusHistory: Array<{
    from: string | null;
    to: string;
    at: string;
    actor: string;
    role: string;
    note: string | null;
  }>;
  createdAt: string;
};

type LiquidityBanner = {
  openObligations: string;
  operationalCash: string;
  pendingInvestmentBridgeAvailable: string;
  etfSaleNeedAfterBridge: string;
  shortfall: string;
};

type PayoutDetail = {
  payout: Payout;
  payable: { id: string; brlAmount: string; status: string };
  cashMovement: {
    id: string;
    amount: string;
    bankRef: string | null;
    createdAt: string;
  } | null;
  auditEvents: Array<{
    id: string;
    actor: string;
    action: string;
    createdAt: string;
    reason: string | null;
  }>;
};

const STATUS_LABEL: Record<string, string> = {
  ready_to_send: "Pronto para envio",
  sent_to_fx_partner: "Enviado",
  processing: "Processando",
  paid: "Pago",
  failed: "Falha",
  cancelled: "Cancelado",
  reconciled: "Conciliado",
};

const STATUS_COLOR: Record<string, { bg: string; fg: string }> = {
  ready_to_send: { bg: "#1e2a3a", fg: "#9ccfff" },
  sent_to_fx_partner: { bg: "#2a2410", fg: "#ffd479" },
  processing: { bg: "#2a2410", fg: "#ffd479" },
  paid: { bg: "#143a23", fg: "#bff5d0" },
  failed: { bg: "#3a1a1a", fg: "#ff8a8a" },
  cancelled: { bg: "#2a2a2a", fg: "#cccccc" },
  reconciled: { bg: "#143a23", fg: "#bff5d0" },
};

function newSubmissionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export default function FxPartnerPayoutsQueuePage() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [items, setItems] = useState<Payout[]>([]);
  const [banner, setBanner] = useState<LiquidityBanner | null>(null);
  const [accounts, setAccounts] = useState<CashAccountRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("");
  const [reload, setReload] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    const q = filter ? `&status=${filter}` : "";
    Promise.all([
      api.get<{ items: Payout[] }>(`/fx-partner-payouts?productId=${productId}${q}`),
      api.get<LiquidityBanner>(`/fx-partner-payouts/liquidity-banner?productId=${productId}`),
      api.get<{ items: CashAccountRow[] }>(`/cash/accounts?productId=${productId}`),
    ])
      .then(([p, b, a]) => {
        setItems(p.items);
        setBanner(b);
        setAccounts(a.items);
      })
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, filter, reload]);

  useEffect(() => {
    // Open detail from URL hash on first load
    const hash = window.location.hash.replace(/^#/, "");
    if (hash) setOpenId(hash);
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 className="h1" style={{ margin: 0 }}>Pagamentos de Resgate — Parceiro de câmbio (FX Partner)</h1>

      {banner && <LiquidityBannerCards banner={banner} />}

      <div className="banner banner-info">
        Tela de <strong>acompanhamento manual</strong> dos pagamentos de resgate
        (não é uma integração PIX ao vivo). Marcar como <strong>pago</strong>{" "}
        debita o caixa do produto e atualiza o status do pagamento. Nenhuma
        transição altera cota, NAV ou unidades.
      </div>

      {err && <div className="banner">{err}</div>}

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
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label className="sb-label" style={{ margin: 0 }}>Filtro:</label>
            <select className="select" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">Todos</option>
              <option value="ready_to_send">Pronto para envio</option>
              <option value="sent_to_fx_partner">Enviado</option>
              <option value="processing">Processando</option>
              <option value="paid">Pago</option>
              <option value="failed">Falha</option>
              <option value="cancelled">Cancelado</option>
              <option value="reconciled">Conciliado</option>
            </select>
          </div>
          <a
            className="btn"
            href={csvUrl(`/fx-partner-payouts?productId=${productId}${filter ? `&status=${filter}` : ""}`)}
            target="_blank"
            rel="noreferrer"
          >
            Exportar CSV
          </a>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Usuário</th>
              <th className="num">Valor</th>
              <th>Pgto. esperado</th>
              <th>Status</th>
              <th>Ref. externa</th>
              <th>Pago em</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => {
              const col = STATUS_COLOR[p.status] ?? { bg: "#eee", fg: "#333" };
              return (
                <tr key={p.id} id={p.id}>
                  <td>{p.fxPartnerUserId}</td>
                  <td className="num">{fmtMoney(p.brlAmount)}</td>
                  <td>{fmtDate(p.expectedPaymentBusinessDate)}</td>
                  <td>
                    <span
                      className="tag"
                      style={{
                        background: col.bg,
                        color: col.fg,
                        padding: "2px 8px",
                        borderRadius: 4,
                        fontSize: 11,
                      }}
                    >
                      {STATUS_LABEL[p.status] ?? p.status}
                    </span>
                  </td>
                  <td style={{ fontFamily: "monospace", fontSize: 11 }}>
                    {p.externalRef ?? "—"}
                  </td>
                  <td>{p.actualPaidBusinessDate ? fmtDate(p.actualPaidBusinessDate) : "—"}</td>
                  <td>
                    <button
                      className="btn"
                      onClick={() => setOpenId(openId === p.id ? null : p.id)}
                    >
                      {openId === p.id ? "Fechar" : "Detalhes"}
                    </button>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={7} className="muted" style={{ padding: 20, textAlign: "center" }}>
                  Nenhum payout.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {openId && (
        <PayoutDetailPanel
          payoutId={openId}
          accounts={accounts}
          onClose={() => setOpenId(null)}
          onChanged={() => setReload((n) => n + 1)}
        />
      )}
    </div>
  );
}

function LiquidityBannerCards({ banner }: { banner: LiquidityBanner }) {
  const cards = [
    { label: "Obrigações em aberto", value: banner.openObligations },
    { label: "Caixa operacional livre", value: banner.operationalCash },
    { label: "Aportes pendentes disponíveis", value: banner.pendingInvestmentBridgeAvailable },
    { label: "Venda LFTS11 necessária (após ponte)", value: banner.etfSaleNeedAfterBridge },
    { label: "Déficit", value: banner.shortfall, alert: banner.shortfall !== "0.00" },
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12 }}>
      {cards.map((c) => (
        <div
          key={c.label}
          className="panel panel-pad"
          style={c.alert ? { borderColor: "#ff8a8a", borderWidth: 2 } : undefined}
        >
          <div className="sb-label" style={{ marginBottom: 4 }}>{c.label}</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{fmtMoney(c.value)}</div>
        </div>
      ))}
    </div>
  );
}

function PayoutDetailPanel({
  payoutId,
  accounts,
  onClose,
  onChanged,
}: {
  payoutId: string;
  accounts: CashAccountRow[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<PayoutDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setErr(null);
    api
      .get<PayoutDetail>(`/fx-partner-payouts/${payoutId}`)
      .then((d) => setDetail(d))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [payoutId, reload]);

  if (!detail) {
    return (
      <div className="panel panel-pad">
        {err ? <div className="banner">{err}</div> : "Carregando…"}
      </div>
    );
  }

  return (
    <div className="panel">
      <div
        className="panel-pad"
        style={{
          borderBottom: "1px solid var(--border)",
          display: "flex",
          justifyContent: "space-between",
        }}
      >
        <h2 className="h2">
          Payout · {detail.payout.fxPartnerUserId} · {fmtMoney(detail.payout.brlAmount)}
        </h2>
        <button className="btn" onClick={onClose}>Fechar</button>
      </div>
      <div className="panel-pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <TransitionActions
          payout={detail.payout}
          payable={detail.payable}
          claimPixFetched={detail.auditEvents.some(
            (audit) =>
              audit.action === "claim_pix_fetched" ||
              audit.action === "redemption_payout.claim_pix_fetched",
          )}
          accounts={accounts}
          onDone={() => {
            setReload((n) => n + 1);
            onChanged();
          }}
        />
        <Timeline payout={detail.payout} audits={detail.auditEvents} />
      </div>
    </div>
  );
}

function TransitionActions({
  payout,
  payable,
  claimPixFetched,
  accounts,
  onDone,
}: {
  payout: Payout;
  payable: PayoutDetail["payable"];
  claimPixFetched: boolean;
  accounts: CashAccountRow[];
  onDone: () => void;
}) {
  const status = payout.status;
  const pixEligible = ["ready_to_send", "sent_to_fx_partner", "processing", "failed"].includes(status);
  return (
    <div className="panel panel-pad" style={{ background: "#f7f8fc" }}>
      {status === "ready_to_send" && !claimPixFetched && (
        <AdjustAmountDialog
          payout={payout}
          payable={payable}
          onDone={onDone}
        />
      )}
      {pixEligible && <ClaimPixPanel payout={payout} accounts={accounts} onDone={onDone} />}
      <h3 className="h2" style={{ fontSize: 14, marginTop: 0 }}>Próximas ações</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {status === "ready_to_send" && (
          <SendForm payoutId={payout.id} onDone={onDone} />
        )}
        {status === "sent_to_fx_partner" && (
          <>
            <SimpleTransition
              payoutId={payout.id}
              toStatus="processing"
              label="Marcar como processando"
              onDone={onDone}
            />
            <FailForm payoutId={payout.id} onDone={onDone} />
            <CancelForm payoutId={payout.id} onDone={onDone} />
          </>
        )}
        {status === "processing" && (
          <>
            <PaidForm payout={payout} accounts={accounts} onDone={onDone} />
            <FailForm payoutId={payout.id} onDone={onDone} />
          </>
        )}
        {status === "paid" && <ReconcileForm payout={payout} onDone={onDone} />}
        {status === "failed" && (
          <>
            <SimpleTransition
              payoutId={payout.id}
              toStatus="ready_to_send"
              label="Tentar novamente (voltar a pronto para envio)"
              onDone={onDone}
            />
            <CancelForm payoutId={payout.id} onDone={onDone} />
          </>
        )}
        {(status === "cancelled" || status === "reconciled") && (
          <div className="muted">Estado terminal — nenhuma ação disponível.</div>
        )}
      </div>
    </div>
  );
}

function AdjustAmountDialog({
  payout,
  payable,
  onDone,
}: {
  payout: Payout;
  payable: PayoutDetail["payable"];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [newAmount, setNewAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amountValid =
    /^\d+\.\d{2}$/.test(newAmount) &&
    Number(newAmount) > 0 &&
    Number(newAmount) < Number(payable.brlAmount);

  const submit = async () => {
    if (!amountValid || !reason.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/redemption-payables/${payable.id}/adjust-amount`, {
        newAmountBrl: newAmount,
        reason: reason.trim(),
      });
      setOpen(false);
      setNewAmount("");
      setReason("");
      onDone();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 12 }}>
      <button className="btn" onClick={() => setOpen(true)}>
        Ajustar valor
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ajustar valor do resgate</DialogTitle>
            <DialogDescription>
              Reduza o passivo antes de gerar o PIX. O valor do payout será
              atualizado junto com o passivo.
            </DialogDescription>
          </DialogHeader>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <label>
              <span className="sb-label">Novo valor</span>
              <input
                className="input"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
              />
            </label>
            <label>
              <span className="sb-label">Motivo</span>
              <textarea
                className="input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                placeholder="Informe o motivo do ajuste"
              />
            </label>
            {newAmount && (
              <div className="banner banner-info">
                de <strong>{fmtMoney(payout.brlAmount)}</strong> para{" "}
                <strong>{amountValid ? fmtMoney(newAmount) : newAmount}</strong>
              </div>
            )}
            {newAmount && !amountValid && (
              <div className="banner">
                Informe um valor positivo, com duas casas decimais, menor que o
                valor atual.
              </div>
            )}
            {err && <div className="banner">{err}</div>}
          </div>
          <DialogFooter>
            <button className="btn" onClick={() => setOpen(false)} disabled={busy}>
              Cancelar
            </button>
            <button
              className="btn btn-primary"
              onClick={submit}
              disabled={busy || !amountValid || !reason.trim()}
            >
              {busy ? "Salvando…" : "Confirmar ajuste"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type PixData = {
  pixCode: string;
  pixQrCode: string | null;
  amount: string | null;
  finalCryptoAmount: string | null;
  currency: string | null;
  simulated: boolean;
  mode: string;
  fetchedAt: string;
};

type ClaimPixResponse = {
  ok: boolean;
  payoutId: string;
  transactionId: string;
  pix: PixData;
  validitySeconds: number;
};

// Slice 4 — Fetch the PIX from FX Partner (or a simulated one when the payout
// switch is off) and guide the operator through the manual payment. Fetching
// the PIX NEVER changes the payout state; only the existing transition
// actions below ("Próximas ações") can advance it to paid.
function ClaimPixPanel({
  payout,
  accounts,
  onDone,
}: {
  payout: Payout;
  accounts: CashAccountRow[];
  onDone: () => void;
}) {
  const [resp, setResp] = useState<ClaimPixResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!resp) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [resp]);

  const fetchPix = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<ClaimPixResponse>(
        `/fx-partner-payouts/${payout.id}/claim-pix`,
        {},
      );
      setResp(r);
      setConfirming(false);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const secondsLeft = resp
    ? Math.max(
        0,
        Math.floor(
          (new Date(resp.pix.fetchedAt).getTime() + resp.validitySeconds * 1000 - now) / 1000,
        ),
      )
    : 0;
  const expired = resp !== null && secondsLeft === 0;

  const qrIsImage = resp?.pix.pixQrCode?.startsWith("data:image") ?? false;

  return (
    <div
      className="panel panel-pad"
      style={{ marginBottom: 12, border: "1px solid var(--border)" }}
    >
      <h3 className="h2" style={{ fontSize: 14, marginTop: 0 }}>
        Pagamento via PIX (FX Partner)
      </h3>

      {!resp && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="muted" style={{ fontSize: 12 }}>
            Obtém o código PIX deste resgate junto ao Parceiro de câmbio (FX Partner). Buscar o PIX não
            altera o status do payout — o pagamento é executado manualmente no
            banco e confirmado depois.
          </div>
          <div>
            <button className="btn btn-primary" onClick={fetchPix} disabled={busy}>
              {busy ? "…" : "Obter PIX do Parceiro de câmbio (FX Partner)"}
            </button>
          </div>
        </div>
      )}

      {err && <div className="banner">{err}</div>}

      {resp && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {resp.pix.simulated && (
            <div
              className="banner"
              style={{ background: "#3a2e10", color: "#ffd479", fontWeight: 700 }}
            >
              SIMULADO — modo de pagamento desligado (FX_PARTNER_PAYOUT_MODE=off).
              Este PIX é fictício e NÃO deve ser pago.
            </div>
          )}
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ background: "#fff", padding: 8, borderRadius: 6 }}>
              {qrIsImage ? (
                <img
                  src={resp.pix.pixQrCode as string}
                  alt="PIX QR Code"
                  width={160}
                  height={160}
                />
              ) : (
                <QRCodeSVG value={resp.pix.pixQrCode || resp.pix.pixCode} size={160} />
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 240 }}>
              <div>
                <div className="sb-label">Código PIX (copia e cola)</div>
                <div
                  style={{
                    fontFamily: "monospace",
                    fontSize: 11,
                    wordBreak: "break-all",
                    background: "#eef0f6",
                    padding: 6,
                    borderRadius: 4,
                  }}
                >
                  {resp.pix.pixCode}
                </div>
                <button
                  className="btn"
                  style={{ marginTop: 4 }}
                  onClick={() => void navigator.clipboard.writeText(resp.pix.pixCode)}
                >
                  Copiar código
                </button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, fontSize: 13 }}>
                <div>
                  <span className="sb-label">Valor: </span>
                  {resp.pix.amount ? fmtMoney(resp.pix.amount) : "—"}
                </div>
                <div>
                  <span className="sb-label">Moeda: </span>
                  {resp.pix.currency ?? "—"}
                </div>
                <div>
                  <span className="sb-label">Valor cripto final: </span>
                  {resp.pix.finalCryptoAmount ?? "—"}
                </div>
                <div>
                  <span className="sb-label">Transação: </span>
                  <span style={{ fontFamily: "monospace", fontSize: 11 }}>
                    {resp.transactionId}
                  </span>
                </div>
              </div>
              {!expired ? (
                <div style={{ fontSize: 12 }}>
                  Validade do PIX:{" "}
                  <strong>
                    {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
                  </strong>{" "}
                  (5 minutos)
                </div>
              ) : (
                <div className="banner" style={{ background: "#3a1a1a", color: "#ff8a8a" }}>
                  PIX expirado.{" "}
                  <button className="btn" onClick={fetchPix} disabled={busy}>
                    {busy ? "…" : "Gerar novo PIX"}
                  </button>
                </div>
              )}
            </div>
          </div>

          {!expired && (
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
              {!confirming ? (
                <button className="btn btn-primary" onClick={() => setConfirming(true)}>
                  Confirmar pagamento realizado
                </button>
              ) : payout.status === "processing" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Confirme abaixo os dados do pagamento executado no banco.
                    Esta confirmação usa a transição padrão para <strong>pago</strong>.
                  </div>
                  <PaidForm payout={payout} accounts={accounts} onDone={onDone} />
                </div>
              ) : (
                <div className="banner banner-info">
                  Para confirmar o pagamento, avance o payout pelas ações abaixo
                  até <strong>processando</strong> (enviado → processando) e a
                  confirmação de pagamento aparecerá aqui e em "Próximas ações".
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function postTransition(payoutId: string, body: Record<string, unknown>) {
  return api.post(
    `/fx-partner-payouts/${payoutId}/transition`,
    { ...body, clientSubmissionId: newSubmissionId() },
  );
}

function SimpleTransition({
  payoutId,
  toStatus,
  label,
  onDone,
}: {
  payoutId: string;
  toStatus: string;
  label: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const click = async () => {
    setBusy(true);
    try {
      await postTransition(payoutId, { toStatus });
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="btn btn-primary" onClick={click} disabled={busy}>
      {busy ? "…" : label}
    </button>
  );
}

function SendForm({ payoutId, onDone }: { payoutId: string; onDone: () => void }) {
  const [externalRef, setExternalRef] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!externalRef.trim()) return;
    setBusy(true);
    try {
      await postTransition(payoutId, {
        toStatus: "sent_to_fx_partner",
        externalRef: externalRef.trim(),
      });
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <input
        className="select"
        type="text"
        placeholder="Referência externa (ID FX Partner)"
        value={externalRef}
        onChange={(e) => setExternalRef(e.target.value)}
        style={{ flex: 1 }}
      />
      <button className="btn btn-primary" onClick={submit} disabled={busy || !externalRef.trim()}>
        {busy ? "…" : "Marcar como enviado"}
      </button>
    </div>
  );
}

function PaidForm({
  payout,
  accounts,
  onDone,
}: {
  payout: Payout;
  accounts: CashAccountRow[];
  onDone: () => void;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [paidAmount, setPaidAmount] = useState(payout.brlAmount);
  const [bankRef, setBankRef] = useState("");
  const [forceOverride, setForceOverride] = useState(false);
  const [justification, setJustification] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);

  const mismatch = useMemo(
    () => Number(paidAmount) !== Number(payout.brlAmount),
    [paidAmount, payout.brlAmount],
  );

  const submit = async () => {
    setBusy(true);
    try {
      await postTransition(payout.id, {
        toStatus: "paid",
        cashAccountId: accountId,
        paidAmountBrl: paidAmount,
        bankRef: bankRef.trim() || undefined,
        forceAmountOverride: mismatch ? forceOverride : false,
        justification: mismatch ? justification : undefined,
        acknowledgedCashShortfall: ack,
      });
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <strong>Marcar como pago</strong>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
        <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({fmtMoney(a.currentBalance)})
            </option>
          ))}
        </select>
        <input
          className="select"
          type="number"
          step="0.01"
          value={paidAmount}
          onChange={(e) => setPaidAmount(e.target.value)}
          placeholder="Valor pago"
        />
        <input
          className="select"
          type="text"
          placeholder="Bank/PIX ref (recomendado)"
          value={bankRef}
          onChange={(e) => setBankRef(e.target.value)}
        />
      </div>
      {mismatch && (
        <div className="banner" style={{ background: "#3a2e10", color: "#ffd479" }}>
          Valor pago ({fmtMoney(paidAmount)}) difere do payable ({fmtMoney(payout.brlAmount)}).
          <label style={{ display: "block", marginTop: 6 }}>
            <input type="checkbox" checked={forceOverride} onChange={(e) => setForceOverride(e.target.checked)} />
            {" "}Forçar override (payable ficará em pagamento em curso).
          </label>
          {forceOverride && (
            <input
              className="select"
              type="text"
              placeholder="Justificativa (obrigatória)"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              style={{ marginTop: 6, width: "100%" }}
            />
          )}
        </div>
      )}
      <label>
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        {" "}Reconheço possível saldo insuficiente na conta.
      </label>
      <button
        className="btn btn-primary"
        onClick={submit}
        disabled={busy || (mismatch && (!forceOverride || !justification.trim()))}
      >
        {busy ? "…" : "Confirmar pagamento"}
      </button>
    </div>
  );
}

function ReconcileForm({ payout, onDone }: { payout: Payout; onDone: () => void }) {
  const [ref, setRef] = useState("");
  const [force, setForce] = useState(false);
  const [justification, setJustification] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await postTransition(payout.id, {
        toStatus: "reconciled",
        reconciliationReference: ref.trim(),
        forceReconcile: force,
        justification: force ? justification : undefined,
      });
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <strong>Conciliar com extrato</strong>
      <input
        className="select"
        type="text"
        placeholder="Referência do extrato bancário"
        value={ref}
        onChange={(e) => setRef(e.target.value)}
      />
      <label>
        <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
        {" "}Forçar conciliação mesmo com referência diferente
      </label>
      {force && (
        <input
          className="select"
          type="text"
          placeholder="Justificativa (obrigatória)"
          value={justification}
          onChange={(e) => setJustification(e.target.value)}
        />
      )}
      <button
        className="btn btn-primary"
        onClick={submit}
        disabled={busy || !ref.trim() || (force && !justification.trim())}
      >
        {busy ? "…" : "Conciliar"}
      </button>
    </div>
  );
}

function FailForm({ payoutId, onDone }: { payoutId: string; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await postTransition(payoutId, {
        toStatus: "failed",
        failedReason: reason.trim(),
      });
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <input
        className="select"
        type="text"
        placeholder="Motivo da falha"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        style={{ flex: 1 }}
      />
      <button className="btn" onClick={submit} disabled={busy || !reason.trim()}>
        {busy ? "…" : "Marcar como falha"}
      </button>
    </div>
  );
}

function CancelForm({ payoutId, onDone }: { payoutId: string; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return;
    if (!window.confirm("Cancelar o payout? Esta ação NÃO restaura unidades nem altera cota.")) return;
    setBusy(true);
    try {
      await postTransition(payoutId, {
        toStatus: "cancelled",
        cancelledReason: reason.trim(),
      });
      onDone();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <input
        className="select"
        type="text"
        placeholder="Motivo do cancelamento"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        style={{ flex: 1 }}
      />
      <button className="btn" onClick={submit} disabled={busy || !reason.trim()}>
        {busy ? "…" : "Cancelar payout"}
      </button>
    </div>
  );
}

function Timeline({
  payout,
  audits,
}: {
  payout: Payout;
  audits: PayoutDetail["auditEvents"];
}) {
  const history = payout.statusHistory ?? [];
  return (
    <div>
      <h3 className="h2" style={{ fontSize: 14, marginTop: 0 }}>Linha do tempo</h3>
      <table className="data">
        <thead>
          <tr>
            <th>Quando</th>
            <th>De → Para</th>
            <th>Operador</th>
            <th>Nota</th>
          </tr>
        </thead>
        <tbody>
          {history.map((h, i) => (
            <tr key={i}>
              <td>{fmtDateTimeBR(h.at)}</td>
              <td>
                <span className="tag tag-muted">{h.from ?? "∅"}</span>
                {" → "}
                <span className="tag tag-muted">{h.to}</span>
              </td>
              <td>{h.actor} ({h.role})</td>
              <td>{h.note ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {audits.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <details>
            <summary className="muted">Log de auditoria ({audits.length} eventos)</summary>
            <ul style={{ fontSize: 12, marginTop: 6 }}>
              {audits.map((a) => (
                <li key={a.id}>
                  {fmtDateTimeBR(a.createdAt)} · <code>{a.action}</code> · {a.actor}
                  {a.reason && ` · "${a.reason}"`}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </div>
  );
}
