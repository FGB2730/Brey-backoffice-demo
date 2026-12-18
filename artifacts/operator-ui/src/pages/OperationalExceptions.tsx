import { useEffect, useState } from "react";
import { RequireProduct } from "@/components/Shell";
import { api, friendlyError } from "@/lib/api";
import { fmtDate, fmtDateTimeBR, fmtMoney, fmtNumber } from "@/lib/format";
import { useSelectedProductId } from "@/lib/store";

type ExceptionStatus =
  | "pending_review"
  | "approved_next_cotization"
  | "rejected"
  | "escalated_reprocessing";

type OperationalException = {
  id: string;
  productId: string;
  externalEventId: string;
  eventKind: "investment" | "redemption";
  exceptionType: string;
  status: ExceptionStatus;
  fxPartnerUserId: string;
  originalRequestBusinessDate: string;
  originalCotizationBusinessDate: string;
  originalPaymentBusinessDate: string;
  suggestedCotizationBusinessDate: string | null;
  suggestedPaymentBusinessDate: string | null;
  effectiveCotizationBusinessDate: string | null;
  effectivePaymentBusinessDate: string | null;
  receivedAtUtc: string;
  amountBrl: string | null;
  units: string | null;
  resolutionReason: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
  resolvedFxPartnerEventId: string | null;
  createdAt: string;
};

const statusLabel: Record<ExceptionStatus, string> = {
  pending_review: "Aguardando análise",
  approved_next_cotization: "Aprovada",
  rejected: "Rejeitada",
  escalated_reprocessing: "Escalonada",
};

const statusTagClass: Record<ExceptionStatus, string> = {
  pending_review: "tag tag-warn",
  approved_next_cotization: "tag tag-ok",
  rejected: "tag tag-err",
  escalated_reprocessing: "tag tag-info",
};

const kindLabel = (k: "investment" | "redemption") =>
  k === "investment" ? "Aporte" : "Resgate";

export default function OperationalExceptions() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 className="h1">Exceções Operacionais</h1>
      <div className="banner banner-info">
        Eventos de aporte ou resgate recebidos com data de cotização já fechada são
        encaminhados aqui para análise e resolução manual pelo administrador.
      </div>
      <Inner />
    </div>
  );
}

function Inner() {
  const [productId] = useSelectedProductId();
  const [rows, setRows] = useState<OperationalException[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [selected, setSelected] = useState<OperationalException | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams();
    if (productId) params.set("productId", productId);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (kindFilter !== "all") params.set("eventKind", kindFilter);

    api
      .get<{ items: OperationalException[] }>(`/operational-exceptions?${params}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [productId, statusFilter, kindFilter, reload]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select
          className="select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">Todos os status</option>
          <option value="pending_review">Aguardando análise</option>
          <option value="approved_next_cotization">Aprovadas</option>
          <option value="rejected">Rejeitadas</option>
          <option value="escalated_reprocessing">Escalonadas</option>
        </select>
        <select
          className="select"
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
        >
          <option value="all">Todos os tipos</option>
          <option value="investment">Aportes</option>
          <option value="redemption">Resgates</option>
        </select>
        <span className="muted" style={{ marginLeft: "auto" }}>
          {rows.length} exceção(ões)
        </span>
      </div>

      {err && <div className="banner">{err}</div>}

      {selected && (
        <ExceptionDetail
          exc={selected}
          onClose={() => setSelected(null)}
          onResolved={() => {
            setSelected(null);
            setReload((n) => n + 1);
          }}
        />
      )}

      <div className="panel">
        <table className="data">
          <thead>
            <tr>
              <th>Tipo</th>
              <th>Usuário</th>
              <th className="num">Valor / Cotas</th>
              <th>D cot. original</th>
              <th>D cot. sugerida</th>
              <th>Recebido em</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>
                  Nenhuma exceção encontrada para os filtros selecionados.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} style={{ cursor: "pointer" }} onClick={() => setSelected(r)}>
                <td>
                  <span className={r.eventKind === "investment" ? "tag tag-info" : "tag tag-warn"}>
                    {kindLabel(r.eventKind)}
                  </span>
                </td>
                <td className="mono" style={{ fontSize: 11 }}>
                  {r.fxPartnerUserId}
                </td>
                <td className="num">
                  {r.amountBrl ? fmtMoney(r.amountBrl) : r.units ? fmtNumber(r.units) + " cotas" : "—"}
                </td>
                <td className="mono">{fmtDate(r.originalCotizationBusinessDate)}</td>
                <td className="mono">
                  {r.effectiveCotizationBusinessDate
                    ? fmtDate(r.effectiveCotizationBusinessDate)
                    : r.suggestedCotizationBusinessDate
                      ? fmtDate(r.suggestedCotizationBusinessDate)
                      : "—"}
                </td>
                <td className="mono" style={{ fontSize: 11 }}>
                  {fmtDateTimeBR(r.receivedAtUtc)}
                </td>
                <td>
                  <span className={statusTagClass[r.status]}>{statusLabel[r.status]}</span>
                </td>
                <td>
                  <button
                    className="btn-link"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(r);
                    }}
                  >
                    Ver →
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type ResolveAction = "roll_forward_next_open" | "reject" | "escalate_reprocessing";

function ExceptionDetail({
  exc,
  onClose,
  onResolved,
}: {
  exc: OperationalException;
  onClose: () => void;
  onResolved: () => void;
}) {
  const isAdmin = true; // Role is enforced by the API; UI enables action buttons for all
  const isPending = exc.status === "pending_review";

  const [action, setAction] = useState<ResolveAction>("roll_forward_next_open");
  const [effectiveDate, setEffectiveDate] = useState(
    exc.suggestedCotizationBusinessDate ?? "",
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [resolveErr, setResolveErr] = useState<string | null>(null);

  const handleResolve = async () => {
    setSaving(true);
    setResolveErr(null);
    try {
      const body: Record<string, unknown> = { action, reason: reason || undefined };
      if (action === "roll_forward_next_open") {
        body.effectiveCotizationDate = effectiveDate;
      }
      await api.post(`/operational-exceptions/${exc.id}/resolve`, body);
      onResolved();
    } catch (e: unknown) {
      setResolveErr(friendlyError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="panel panel-pad"
      style={{ borderLeft: "4px solid var(--accent)", display: "flex", flexDirection: "column", gap: 16 }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h2 className="h2" style={{ marginBottom: 4 }}>
            Exceção — {kindLabel(exc.eventKind)}
          </h2>
          <div className="mono muted" style={{ fontSize: 11 }}>{exc.id}</div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className={statusTagClass[exc.status]}>{statusLabel[exc.status]}</span>
          <button className="btn-link" onClick={onClose}>✕ Fechar</button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
          gap: 12,
        }}
      >
        <Field label="ID externo" value={exc.externalEventId} mono />
        <Field label="Usuário" value={exc.fxPartnerUserId} mono />
        {exc.amountBrl && <Field label="Valor" value={fmtMoney(exc.amountBrl)} />}
        {exc.units && <Field label="Cotas solicitadas" value={fmtNumber(exc.units)} />}
        <Field label="D solicitação" value={fmtDate(exc.originalRequestBusinessDate)} mono />
        <Field label="D cot. original" value={fmtDate(exc.originalCotizationBusinessDate)} mono />
        <Field label="D pgto. original" value={fmtDate(exc.originalPaymentBusinessDate)} mono />
        <Field
          label="D cot. sugerida"
          value={exc.suggestedCotizationBusinessDate ? fmtDate(exc.suggestedCotizationBusinessDate) : "—"}
          mono
        />
        {exc.effectiveCotizationBusinessDate && (
          <Field
            label="D cot. efetiva"
            value={fmtDate(exc.effectiveCotizationBusinessDate)}
            mono
          />
        )}
        {exc.effectivePaymentBusinessDate && (
          <Field
            label="D pgto. efetiva"
            value={fmtDate(exc.effectivePaymentBusinessDate)}
            mono
          />
        )}
        <Field label="Recebido em" value={fmtDateTimeBR(exc.receivedAtUtc)} mono />
        {exc.resolvedAt && <Field label="Resolvido em" value={fmtDateTimeBR(exc.resolvedAt)} mono />}
        {exc.resolvedByEmail && <Field label="Resolvido por" value={exc.resolvedByEmail} />}
        {exc.resolutionReason && <Field label="Motivo" value={exc.resolutionReason} />}
        {exc.resolvedFxPartnerEventId && (
          <Field label="Evento criado (ID)" value={exc.resolvedFxPartnerEventId} mono />
        )}
      </div>

      {isPending && (
        <div
          className="panel-pad"
          style={{
            borderTop: "1px solid var(--border)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <h3 className="h3" style={{ marginBottom: 0 }}>Resolução (admin)</h3>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <input
                type="radio"
                name="action"
                value="roll_forward_next_open"
                checked={action === "roll_forward_next_open"}
                onChange={() => setAction("roll_forward_next_open")}
              />
              Reencaminhar para próxima cotização aberta
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <input
                type="radio"
                name="action"
                value="reject"
                checked={action === "reject"}
                onChange={() => setAction("reject")}
              />
              Rejeitar
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <input
                type="radio"
                name="action"
                value="escalate_reprocessing"
                checked={action === "escalate_reprocessing"}
                onChange={() => setAction("escalate_reprocessing")}
              />
              Escalonar para reprocessamento manual
            </label>
          </div>

          {action === "roll_forward_next_open" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label className="label" htmlFor="eff-date">
                Data de cotização efetiva
              </label>
              <input
                id="eff-date"
                type="date"
                className="input"
                style={{ maxWidth: 200 }}
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
              {exc.suggestedCotizationBusinessDate && (
                <span className="muted" style={{ fontSize: 11 }}>
                  Sugestão do sistema: {fmtDate(exc.suggestedCotizationBusinessDate)}
                </span>
              )}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label className="label" htmlFor="res-reason">
              Motivo / observação (opcional)
            </label>
            <textarea
              id="res-reason"
              className="input"
              rows={2}
              style={{ resize: "vertical" }}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Descreva o motivo da decisão..."
            />
          </div>

          {resolveErr && <div className="banner">{resolveErr}</div>}

          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn btn-primary"
              onClick={handleResolve}
              disabled={saving}
            >
              {saving ? "Salvando…" : "Confirmar resolução"}
            </button>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span className="label" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
        {label}
      </span>
      <span className={mono ? "mono" : ""} style={{ fontSize: 13 }}>
        {value}
      </span>
    </div>
  );
}
