import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type FxPartnerEvent } from "@/lib/api";
import { fmtDate, fmtDateTimeBR, fmtMoney, fmtNumber, brasiliaLocalToUtcIso, nowBrasiliaLocalInput } from "@/lib/format";
import { translateEventKind } from "@/lib/i18n";

export default function Events() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [rows, setRows] = useState<FxPartnerEvent[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | "investment" | "redemption">("all");
  const [reload, setReload] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ items: FxPartnerEvent[] }>(`/events?productId=${productId}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, reload]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const filtered = kindFilter === "all" ? rows : rows.filter((r) => r.kind === kindFilter);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Eventos FX Partner</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <select className="select" value={kindFilter} onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}>
            <option value="all">Todos os tipos</option>
            <option value="investment">Aportes</option>
            <option value="redemption">Resgates</option>
          </select>
          <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "Cancelar registro" : "Registrar evento FX Partner"}
          </button>
        </div>
      </div>

      <div className="banner banner-info">
        Eventos recebidos do Parceiro de câmbio (FX Partner) (aportes e resgates). Cada evento gera um pedido de
        cotização que avança pelo fluxo do produto. Use o registro manual apenas para
        eventos faltantes — a deduplicação é feita por <code>external_event_id</code>.
      </div>

      {toast && <div className="banner banner-info" role="status">{toast}</div>}

      {showForm && (
        <ManualEventForm productId={productId} onCreated={(msg) => { setShowForm(false); setReload((n) => n + 1); setToast(msg); }} />
      )}

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <span className="muted">{filtered.length} evento(s)</span>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Recebido em</th>
              <th>Tipo</th>
              <th>Investidor</th>
              <th className="num">Valor BRL</th>
              <th className="num">Cotas</th>
              <th>D solicitação</th>
              <th>D cotização</th>
              <th>D pagamento</th>
              <th>ID externo</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((e) => (
              <tr key={e.id}>
                <td className="mono" style={{ fontSize: 12 }}>{fmtDateTimeBR(e.receivedAtUtc)}</td>
                <td>
                  <span className={`tag ${e.kind === "investment" ? "tag-included" : "tag-warn"}`}>
                    {translateEventKind(e.kind)}
                  </span>
                </td>
                <td>
                  <div>{e.userName ?? <span className="muted">{e.fxPartnerUserId.slice(0, 8)}…</span>}</div>
                  {e.userDocument && <div className="mono muted" style={{ fontSize: 10 }}>{e.userDocument}</div>}
                </td>
                <td className="num">{fmtMoney(e.brlAmount)}</td>
                <td className="num">{fmtNumber(e.units)}</td>
                <td className="mono">{fmtDate(e.requestBusinessDate)}</td>
                <td className="mono">{fmtDate(e.cotizationBusinessDate)}</td>
                <td className="mono">
                  {e.kind === "redemption" ? fmtDate(e.paymentBusinessDate) : <span className="muted">—</span>}
                </td>
                <td className="mono" style={{ fontSize: 11 }}>{e.source}/{e.externalEventId}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={9} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Nenhum evento FX Partner ainda. Use o botão <strong>Registrar evento FX Partner</strong> para registrar manualmente.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
}

function suggestExternalId(kind: "investment" | "redemption", investorName: string, receivedAt: string): string {
  const prefix = kind === "investment" ? "APORTE" : "RESGATE";
  const dateStr = receivedAt.slice(0, 10);
  const slug = slugify(investorName);
  return slug ? `${prefix}-${slug}-${dateStr}` : "";
}

function ManualEventForm({ productId, onCreated }: { productId: string; onCreated: (msg: string) => void }) {
  const [kind, setKind] = useState<"investment" | "redemption">("investment");
  const [investorName, setInvestorName] = useState("");
  const [externalEventId, setExternalEventId] = useState("");
  const [externalIdManual, setExternalIdManual] = useState(false);
  const [fxPartnerUserId, setFxPartnerUserId] = useState("");
  const [amount, setAmount] = useState("");
  const [units, setUnits] = useState("");
  const [receivedAtLocal, setReceivedAtLocal] = useState(nowBrasiliaLocalInput());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function handleNameChange(name: string) {
    setInvestorName(name);
    if (!externalIdManual) {
      setExternalEventId(suggestExternalId(kind, name, receivedAtLocal));
    }
  }

  function handleKindChange(k: "investment" | "redemption") {
    setKind(k);
    if (!externalIdManual) {
      setExternalEventId(suggestExternalId(k, investorName, receivedAtLocal));
    }
  }

  function handleDateChange(val: string) {
    setReceivedAtLocal(val);
    if (!externalIdManual) {
      setExternalEventId(suggestExternalId(kind, investorName, val));
    }
  }

  function handleExternalIdChange(val: string) {
    setExternalEventId(val);
    setExternalIdManual(true);
  }

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = {
        productId,
        kind,
        source: "manual",
        externalEventId,
        fxPartnerUserId,
        receivedAtUtc: brasiliaLocalToUtcIso(receivedAtLocal),
        rawPayload: investorName ? { investorName } : undefined,
      };
      if (kind === "investment") body.brlAmount = amount;
      else body.units = units;
      await api.post("/events", body);
      const displayName = investorName || fxPartnerUserId;
      onCreated(
        kind === "investment"
          ? `Aporte de R$ ${amount} registrado para ${displayName}.`
          : `Resgate de ${units} cotas registrado para ${displayName}.`,
      );
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel panel-pad" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
      <h2 className="h2" style={{ gridColumn: "1 / -1" }}>Registrar evento FX Partner</h2>

      <Field label="Tipo">
        <select className="select" value={kind} onChange={(e) => handleKindChange(e.target.value as typeof kind)}>
          <option value="investment">Aporte</option>
          <option value="redemption">Resgate</option>
        </select>
      </Field>

      <Field label="Nome do investidor" hint="Usado para gerar o ID externo automaticamente">
        <input
          className="input"
          value={investorName}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder="ex.: Camila Nogueira"
        />
      </Field>

      <Field label="Usuário FX Partner (ID interno)">
        <input className="input" value={fxPartnerUserId} onChange={(e) => setFxPartnerUserId(e.target.value)} placeholder="demo-cotista-01" />
      </Field>

      <Field label="Recebido em (horário de Brasília)">
        <input className="input" type="datetime-local" value={receivedAtLocal} onChange={(e) => handleDateChange(e.target.value)} />
      </Field>

      {kind === "investment" ? (
        <Field label="Valor em BRL">
          <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500000.00" inputMode="decimal" />
        </Field>
      ) : (
        <Field label="Cotas a resgatar">
          <input className="input" value={units} onChange={(e) => setUnits(e.target.value)} placeholder="1000" inputMode="decimal" />
        </Field>
      )}

      <Field label="ID externo (único por evento)" hint={externalIdManual ? "Editado manualmente" : "Gerado automaticamente pelo nome + data"}>
        <input
          className="input"
          value={externalEventId}
          onChange={(e) => handleExternalIdChange(e.target.value)}
          placeholder="APORTE-DEMO-COTISTA-01"
          style={{ fontFamily: "monospace", fontSize: 12 }}
        />
      </Field>

      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center" }}>
        <button className="btn btn-primary" onClick={submit} disabled={busy || !externalEventId || !fxPartnerUserId || (kind === "investment" ? !amount : !units)}>
          {busy ? "Enviando…" : "Registrar evento"}
        </button>
        {err && <span className="muted" style={{ color: "var(--bad)" }}>{err}</span>}
      </div>
      <div className="muted" style={{ gridColumn: "1 / -1", fontSize: 11 }}>
        O horário será convertido para UTC (Brasília = UTC−03:00). O ID externo garante deduplicação — o mesmo ID nunca é aceito duas vezes.
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="muted" style={{ fontSize: 11 }}>{label}</span>
      {children}
      {hint && <span className="muted" style={{ fontSize: 10, marginTop: -2 }}>{hint}</span>}
    </label>
  );
}
