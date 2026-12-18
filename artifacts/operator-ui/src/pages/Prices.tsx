import { useEffect, useMemo, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type PriceRow } from "@/lib/api";
import { fmtDate, fmtDateTimeBR, fmtNumber } from "@/lib/format";
import { translatePriceSource } from "@/lib/i18n";

interface YahooFetchResult {
  ticker: string;
  businessDate: string;
  closePrice: string;
  source: string;
}

export default function Prices() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

function Inner({ productId }: { productId: string }) {
  const [rows, setRows] = useState<PriceRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [tickerFilter, setTickerFilter] = useState("all");

  useEffect(() => {
    api
      .get<{ items: PriceRow[] }>(`/prices?productId=${productId}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, reload]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const tickers = useMemo(() => {
    const s = new Set(rows.map((r) => r.ticker));
    return Array.from(s).sort();
  }, [rows]);
  const filtered = tickerFilter === "all" ? rows : rows.filter((r) => r.ticker === tickerFilter);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Preços</h1>
        <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Fechar formulário" : "Cadastrar preço manual"}
        </button>
      </div>

      <div className="banner banner-info">
        Preços de fechamento diários por ativo. O engine usa estes valores para marcar
        os ativos a mercado durante o fechamento. Há <strong>um único preço</strong> por
        (ativo, data útil) — para corrigir, marque <em>sobrescrever</em> e informe o motivo.
      </div>

      {toast && <div className="banner banner-info" role="status">{toast}</div>}

      <YahooFetchCard
        productId={productId}
        onSaved={(msg) => { setReload((n) => n + 1); setToast(msg); }}
      />

      {showForm && (
        <ManualPriceForm
          productId={productId}
          tickers={tickers}
          onCreated={(msg) => { setShowForm(false); setReload((n) => n + 1); setToast(msg); }}
        />
      )}

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)", display: "flex", gap: 12, alignItems: "center" }}>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span className="muted" style={{ fontSize: 11 }}>Filtrar por ticker:</span>
            <select className="select" value={tickerFilter} onChange={(e) => setTickerFilter(e.target.value)}>
              <option value="all">Todos</option>
              {tickers.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <span className="muted">{filtered.length} cotação(ões)</span>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th>Data útil</th>
              <th>Ticker</th>
              <th className="num">Preço fechamento</th>
              <th>Fonte</th>
              <th>Cadastrado em</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                <td className="mono">{fmtDate(r.businessDate)}</td>
                <td className="mono">{r.ticker}</td>
                <td className="num">{fmtNumber(r.closePrice)}</td>
                <td><span className="tag tag-muted">{translatePriceSource(r.source)}</span></td>
                <td className="mono" style={{ fontSize: 11 }}>{fmtDateTimeBR(r.createdAt)}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={5} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Nenhum preço cadastrado.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function YahooFetchCard({
  productId,
  onSaved,
}: {
  productId: string;
  onSaved: (msg: string) => void;
}) {
  const [status, setStatus] = useState<"idle" | "fetching" | "ready" | "saving" | "done">("idle");
  const [result, setResult] = useState<YahooFetchResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function fetchLatest() {
    setStatus("fetching");
    setErr(null);
    setResult(null);
    try {
      const data = await api.get<YahooFetchResult>("/prices/fetch-yahoo?ticker=LFTS11");
      setResult(data);
      setStatus("ready");
    } catch (e) {
      setErr(friendlyError(e));
      setStatus("idle");
    }
  }

  async function save() {
    if (!result) return;
    setStatus("saving");
    setErr(null);
    try {
      await api.post("/prices", {
        productId,
        ticker: result.ticker,
        businessDate: result.businessDate,
        closePrice: result.closePrice,
        source: "yahoo_finance",
      });
      setStatus("done");
      onSaved(`LFTS11 em ${fmtDate(result.businessDate)} salvo: R$ ${result.closePrice} (Yahoo Finance)`);
      setTimeout(() => { setStatus("idle"); setResult(null); }, 2000);
    } catch (e) {
      setErr(friendlyError(e));
      setStatus("ready");
    }
  }

  return (
    <div className="panel panel-pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <span style={{ fontWeight: 600, fontSize: 13 }}>Buscar preço de fechamento — LFTS11</span>
          <span className="muted" style={{ fontSize: 11, marginLeft: 8 }}>via Yahoo Finance · último pregão completo</span>
        </div>
        <button
          className="btn btn-primary"
          onClick={fetchLatest}
          disabled={status === "fetching" || status === "saving"}
        >
          {status === "fetching" ? "Buscando…" : "Buscar preço"}
        </button>
      </div>

      {result && status !== "done" && (
        <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "10px 0 2px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="muted" style={{ fontSize: 11 }}>Data útil</span>
            <span className="mono" style={{ fontSize: 14 }}>{fmtDate(result.businessDate)}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="muted" style={{ fontSize: 11 }}>Preço de fechamento</span>
            <span className="mono" style={{ fontWeight: 700, fontSize: 18 }}>R$ {fmtNumber(result.closePrice)}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="muted" style={{ fontSize: 11 }}>Fonte</span>
            <span className="tag tag-muted">Yahoo Finance</span>
          </div>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
            {err && <span style={{ color: "var(--bad)", fontSize: 12 }}>{err}</span>}
            <button
              className="btn btn-primary"
              onClick={save}
              disabled={status === "saving"}
            >
              {status === "saving" ? "Salvando…" : "Confirmar e salvar"}
            </button>
            <button className="btn" onClick={() => { setResult(null); setStatus("idle"); setErr(null); }}>
              Descartar
            </button>
          </div>
        </div>
      )}

      {status === "done" && (
        <span className="muted" style={{ fontSize: 12 }}>✓ Salvo com sucesso.</span>
      )}

      {err && status === "idle" && (
        <span style={{ color: "var(--bad)", fontSize: 12 }}>{err}</span>
      )}
    </div>
  );
}

function normalizeDecimal(s: string): string {
  // accept "100,45" → "100.45" and trim spaces
  return s.trim().replace(/\./g, "").replace(",", ".");
}

function ManualPriceForm({
  productId,
  tickers,
  onCreated,
}: {
  productId: string;
  tickers: string[];
  onCreated: (msg: string) => void;
}) {
  const [ticker, setTicker] = useState("LFTS11");
  const [businessDate, setBusinessDate] = useState("");
  const [closePrice, setClosePrice] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const normalized = closePrice.includes(",") ? normalizeDecimal(closePrice) : closePrice.trim();
      const body: Record<string, unknown> = {
        productId,
        ticker,
        businessDate,
        closePrice: normalized,
        source: "manual",
      };
      if (overwrite) {
        body.overwrite = true;
        body.reason = reason;
      }
      await api.post("/prices", body);
      onCreated(`Preço de ${ticker} em ${fmtDate(businessDate)} cadastrado com sucesso.`);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  const disabled = busy || !ticker || !businessDate || !closePrice || (overwrite && reason.trim().length === 0);
  const knownTickers = Array.from(new Set(["LFTS11", ...tickers]));

  return (
    <div className="panel panel-pad" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
      <h2 className="h2" style={{ gridColumn: "1 / -1" }}>Cadastrar preço manual</h2>
      <Field label="Ticker">
        <select className="select" value={ticker} onChange={(e) => setTicker(e.target.value)}>
          {knownTickers.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </Field>
      <Field label="Data útil">
        <input className="input" type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} />
      </Field>
      <Field label="Preço de fechamento (BRL)">
        <input
          className="input"
          value={closePrice}
          onChange={(e) => setClosePrice(e.target.value)}
          placeholder="100,45"
          inputMode="decimal"
        />
      </Field>
      <Field label="Sobrescrever existente?">
        <label style={{ display: "flex", alignItems: "center", gap: 6, height: 32 }}>
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
          <span className="muted" style={{ fontSize: 12 }}>Marque se já existe preço para esta data</span>
        </label>
      </Field>
      {overwrite && (
        <Field label="Motivo da sobrescrita (obrigatório)">
          <input
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="ex.: correção de preço da corretora"
            style={{ minWidth: 320 }}
          />
        </Field>
      )}
      <div style={{ alignSelf: "end", display: "flex", gap: 8, alignItems: "center", gridColumn: overwrite ? "1 / -1" : undefined }}>
        <button className="btn btn-primary" onClick={submit} disabled={disabled}>
          {busy ? "Enviando…" : overwrite ? "Sobrescrever preço" : "Cadastrar preço"}
        </button>
        {err && <span className="muted" style={{ color: "var(--bad)" }}>{err}</span>}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="muted" style={{ fontSize: 11 }}>{label}</span>
      {children}
    </label>
  );
}
