import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError, type ProductDetail } from "@/lib/api";
import { fmtDate } from "@/lib/format";

// ─── types ────────────────────────────────────────────────────────────────────

type OpeningBalance = {
  id: string;
  productId: string;
  effectiveBusinessDate: string;
  openingCota: string;
  openingUnitsOutstanding: string;
  openingPostBatchEconomicNav: string;
  openingFeePayable: string;
  openingResidual: string;
  notes: string | null;
  createdAt: string;
};

// ─── root ─────────────────────────────────────────────────────────────────────

export default function ProductSettings() {
  return <RequireProduct>{(pid) => <Inner productId={pid} />}</RequireProduct>;
}

// ─── inner ────────────────────────────────────────────────────────────────────

function Inner({ productId }: { productId: string }) {
  const [p, setP] = useState<ProductDetail | null>(null);
  const [ob, setOb] = useState<{ exists: boolean; ob: OpeningBalance | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const reload = () => {
    setErr(null);
    Promise.all([
      api.get<ProductDetail>(`/products/${productId}`),
      api.get<{ exists: boolean; ob: OpeningBalance | null }>(`/opening-balances?productId=${productId}`),
    ]).then(([prod, obRes]) => {
      setP(prod);
      setOb(obRes);
    }).catch((e: unknown) => setErr(friendlyError(e)));
  };

  useEffect(() => {
    setP(null);
    setOb(null);
    setEditing(false);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h1 className="h1">Produto · Configurações</h1>
        {p && !editing && (
          <button className="btn btn-secondary" onClick={() => setEditing(true)}>
            ✏️ Editar parâmetros
          </button>
        )}
      </div>

      {err && <div className="banner">{err}</div>}

      {!p && !err && (
        <div className="empty-state">
          <p className="muted" style={{ margin: 0 }}>Carregando…</p>
        </div>
      )}

      {p && !editing && (
        <ReadView p={p} ob={ob} onEdit={() => setEditing(true)} />
      )}

      {p && editing && (
        <EditView
          p={p}
          onSaved={(updated) => { setP(updated); setEditing(false); }}
          onCancel={() => setEditing(false)}
        />
      )}

      {p && ob !== null && !ob.exists && !editing && (
        <OpeningBalanceCreate productId={productId} onCreated={() => reload()} />
      )}

      {p && ob !== null && ob.exists && ob.ob && (
        <OpeningBalanceView ob={ob.ob} productId={productId} onReplaced={() => reload()} />
      )}
    </div>
  );
}

// ─── read-only view ───────────────────────────────────────────────────────────

function ReadView({ p, ob: _ob, onEdit: _onEdit }: { p: ProductDetail; ob: unknown; onEdit: () => void }) {
  return (
    <>
      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <h2 className="h2">Identificação</h2>
        </div>
        <div className="panel-pad">
          <div className="kv" style={{ maxWidth: 700 }}>
            <span className="k">Nome do produto</span>
            <span className="v" style={{ fontFamily: "inherit" }}>{p.name}</span>

            <span className="k">Identificador externo (FX Partner)</span>
            <span className="v" style={{ fontSize: 12 }}>{p.externalId}</span>

            <span className="k">Identificador interno</span>
            <span className="v" style={{ fontSize: 11 }}>{p.id}</span>

            <span className="k">Ativo desde</span>
            <span className="v">{fmtDate(p.activeFrom)}</span>

            <span className="k">Status</span>
            <span className="v"><span className="tag tag-included">ativo</span></span>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <h2 className="h2">Parâmetros financeiros</h2>
        </div>
        <div className="panel-pad">
          <div className="kv" style={{ maxWidth: 700 }}>
            <span className="k">Moeda base</span>
            <span className="v" style={{ fontFamily: "inherit" }}>BRL · Real brasileiro</span>

            <span className="k">Ativo principal</span>
            <span className="v" style={{ fontFamily: "inherit" }}>LFTS11 · Tesouro Selic ETF</span>

            <span className="k">Taxa anual de administração</span>
            <span className="v">{(Number(p.feeRateAnnual) * 100).toFixed(2)}% a.a.</span>

            <span className="k">Base de dias úteis (provisão de taxa)</span>
            <span className="v">{p.feeBasisDays} dias</span>

            <span className="k">Decimais da cota</span>
            <span className="v">{p.decimalsCota}</span>

            <span className="k">Decimais das cotas (units)</span>
            <span className="v">{p.decimalsUnits}</span>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
          <h2 className="h2">Calendário e janelas operacionais</h2>
        </div>
        <div className="panel-pad">
          <div className="kv" style={{ maxWidth: 700 }}>
            <span className="k">Calendário</span>
            <span className="v" style={{ fontFamily: "inherit" }}>B3 · feriados editáveis manualmente</span>
            <span className="k">Horário de corte (cutoff)</span>
            <span className="v" style={{ fontFamily: "inherit" }}>23:59 (Brasília)</span>
            <span className="k">Janela de cotização</span>
            <span className="v" style={{ fontFamily: "inherit" }}>D+1 para aportes e resgates</span>
            <span className="k">Janela de pagamento de resgate</span>
            <span className="v" style={{ fontFamily: "inherit" }}>D+2 dias úteis após cotização</span>
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
            Parâmetros operacionais fixados pela configuração do produto e usados pelo engine.
          </div>
        </div>
      </div>
    </>
  );
}

// ─── edit view ────────────────────────────────────────────────────────────────

function EditView({
  p,
  onSaved,
  onCancel,
}: {
  p: ProductDetail;
  onSaved: (updated: ProductDetail) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(p.name);
  const [activeFrom, setActiveFrom] = useState(p.activeFrom ?? "");
  const [feePercent, setFeePercent] = useState(
    (Number(p.feeRateAnnual) * 100).toFixed(2),
  );
  const [feeBasisDays, setFeeBasisDays] = useState(String(p.feeBasisDays ?? 252));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setErr(null);
    setSaving(true);
    try {
      const feeDecimal = (parseFloat(feePercent.replace(",", ".")) / 100).toFixed(10);
      const updated = await api.patch<ProductDetail>(`/products/${p.id}`, {
        name: name.trim(),
        feeRateAnnual: feeDecimal,
        feeBasisDays: parseInt(feeBasisDays, 10),
        activeFrom: activeFrom,
      });
      onSaved(updated);
    } catch (e: unknown) {
      setErr(friendlyError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 10 }}>
        <h2 className="h2" style={{ flex: 1 }}>Editar parâmetros do produto</h2>
        <div className="banner banner-info" style={{ margin: 0, padding: "4px 10px", fontSize: 11.5 }}>
          Sem autenticação por enquanto — qualquer operador pode editar
        </div>
      </div>
      <div className="panel-pad" style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 520 }}>

        {err && <div className="banner">{err}</div>}

        <Field label="Nome do produto">
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex: BREY Main Product"
          />
        </Field>

        <Field label="Data de início do fundo (ativo desde)" hint="Formato AAAA-MM-DD — usar o dia útil do primeiro fechamento">
          <input
            className="input"
            type="date"
            value={activeFrom}
            onChange={(e) => setActiveFrom(e.target.value)}
          />
        </Field>

        <Field label="Taxa anual de administração (%)" hint="Ex: 2.00 para 2% a.a. — será dividida por 252 dias úteis por fechamento">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              className="input"
              style={{ maxWidth: 120 }}
              value={feePercent}
              onChange={(e) => setFeePercent(e.target.value)}
              placeholder="2.00"
            />
            <span className="muted">% a.a.</span>
          </div>
        </Field>

        <Field label="Base de dias úteis para provisão de taxa" hint="Padrão B3: 252">
          <input
            className="input"
            style={{ maxWidth: 100 }}
            type="number"
            min={1}
            max={366}
            value={feeBasisDays}
            onChange={(e) => setFeeBasisDays(e.target.value)}
          />
        </Field>

        <div style={{ display: "flex", gap: 10, paddingTop: 4 }}>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? "Salvando…" : "💾 Salvar alterações"}
          </button>
          <button className="btn btn-secondary" onClick={onCancel} disabled={saving}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── opening balance: create ──────────────────────────────────────────────────

function OpeningBalanceCreate({
  productId,
  onCreated,
}: {
  productId: string;
  onCreated: () => void;
}) {
  // Default: today in YYYY-MM-DD
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [openingCota, setOpeningCota] = useState("100.00000000");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const create = async () => {
    setErr(null);
    setSaving(true);
    try {
      await api.post("/opening-balances", {
        productId,
        effectiveBusinessDate: date,
        openingCota,
        openingUnitsOutstanding: "0.00000000",
        openingPostBatchEconomicNav: "0.00",
        openingFeePayable: "0.00",
        openingResidual: "0.00",
        openingCashByAccount: [],
        openingAssetPositions: [],
        openingUserPositions: [],
        notes: notes.trim() || null,
      });
      onCreated();
    } catch (e: unknown) {
      setErr(friendlyError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel" style={{ borderLeft: "4px solid var(--warning)" }}>
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
        <h2 className="h2">⚠️ Saldo de Abertura — não configurado</h2>
      </div>
      <div className="panel-pad" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="banner banner-info">
          O saldo de abertura é o ponto de partida do engine de fechamento. Para um fundo novo,
          defina a <strong>data do primeiro fechamento</strong> e a <strong>cota inicial</strong>.
          As posições de caixa, ativos e cotistas começam em zero — o próprio fechamento do dia D
          vai processá-las a partir dos eventos de aporte e preço.
        </div>

        {err && <div className="banner">{err}</div>}

        <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 420 }}>
          <Field label="Data de referência (primeiro dia útil do fundo)" hint="Deve ser o mesmo dia em que você vai rodar o primeiro fechamento">
            <input
              className="input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>

          <Field label="Cota inicial" hint="Padrão: 100,00000000 — o engine usará esse valor como cota de partida do dia D">
            <input
              className="input"
              style={{ maxWidth: 180 }}
              value={openingCota}
              onChange={(e) => setOpeningCota(e.target.value)}
              placeholder="100.00000000"
            />
          </Field>

          <Field label="Observações (opcional)">
            <input
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Inicio do BREY Main Product — dia D do primeiro aporte"
            />
          </Field>

          <button className="btn btn-primary" onClick={create} disabled={saving}>
            {saving ? "Registrando…" : "✅ Registrar saldo de abertura"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── opening balance: view ─────────────────────────────────────────────────

function OpeningBalanceView({
  ob,
  productId,
  onReplaced,
}: {
  ob: OpeningBalance;
  productId: string;
  onReplaced: () => void;
}) {
  const [replacing, setReplacing] = useState(false);

  if (replacing) {
    return (
      <OpeningBalanceReplace
        productId={productId}
        onReplaced={onReplaced}
        onCancel={() => setReplacing(false)}
      />
    );
  }

  return (
    <div className="panel">
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 12 }}>
        <h2 className="h2" style={{ flex: 1 }}>✅ Saldo de Abertura registrado</h2>
        <button
          className="btn btn-secondary"
          style={{ fontSize: 12 }}
          onClick={() => setReplacing(true)}
        >
          🔄 Substituir
        </button>
      </div>
      <div className="panel-pad">
        <div className="kv" style={{ maxWidth: 600 }}>
          <span className="k">Data de referência</span>
          <span className="v">{fmtDate(ob.effectiveBusinessDate)}</span>
          <span className="k">Cota de abertura</span>
          <span className="v">{ob.openingCota}</span>
          <span className="k">Units em circulação</span>
          <span className="v">{ob.openingUnitsOutstanding}</span>
          <span className="k">NAV econômico pós-batch</span>
          <span className="v">R$ {ob.openingPostBatchEconomicNav}</span>
          {ob.notes && <><span className="k">Observações</span><span className="v">{ob.notes}</span></>}
        </div>
        <div className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
          Substituição permitida apenas antes do primeiro fechamento confirmado.
        </div>
      </div>
    </div>
  );
}

// ─── opening balance: replace ──────────────────────────────────────────────

function OpeningBalanceReplace({
  productId,
  onReplaced,
  onCancel,
}: {
  productId: string;
  onReplaced: () => void;
  onCancel: () => void;
}) {
  const [date, setDate] = useState("2026-02-17");
  const [openingCota, setOpeningCota] = useState("100.00000000");
  const [notes, setNotes] = useState("Início do fundo BREY — dia anterior ao primeiro aporte");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const replace = async () => {
    setErr(null);
    setSaving(true);
    try {
      await api.delete(`/opening-balances?productId=${productId}`);
      await api.post("/opening-balances", {
        productId,
        effectiveBusinessDate: date,
        openingCota,
        openingUnitsOutstanding: "0.00000000",
        openingPostBatchEconomicNav: "0.00",
        openingFeePayable: "0.00",
        openingResidual: "0.00",
        openingCashByAccount: [],
        openingAssetPositions: [],
        openingUserPositions: [],
        notes: notes.trim() || null,
      });
      onReplaced();
    } catch (e: unknown) {
      setErr(friendlyError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel" style={{ borderLeft: "4px solid var(--warning)" }}>
      <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)" }}>
        <h2 className="h2">🔄 Substituir Saldo de Abertura</h2>
      </div>
      <div className="panel-pad" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="banner banner-info">
          O saldo atual será <strong>apagado</strong> e substituído pelos valores abaixo.
          Isso só é permitido antes do primeiro fechamento confirmado.
        </div>

        {err && <div className="banner">{err}</div>}

        <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 420 }}>
          <Field
            label="Data de referência (dia anterior ao primeiro fechamento)"
            hint="Para o BREY Main Product: 2026-02-17 (sexta antes do aporte de 18/fev)"
          >
            <input
              className="input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>

          <Field label="Cota inicial" hint="Para um fundo novo: 100.00000000">
            <input
              className="input"
              style={{ maxWidth: 180 }}
              value={openingCota}
              onChange={(e) => setOpeningCota(e.target.value)}
            />
          </Field>

          <Field label="Observações">
            <input
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn btn-primary" onClick={replace} disabled={saving}>
              {saving ? "Substituindo…" : "✅ Confirmar substituição"}
            </button>
            <button className="btn btn-secondary" onClick={onCancel} disabled={saving}>
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── helper ───────────────────────────────────────────────────────────────────

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <label style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>{label}</label>
      {hint && <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{hint}</span>}
      {children}
    </div>
  );
}
