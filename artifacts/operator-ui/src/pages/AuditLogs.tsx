import { Fragment, useEffect, useMemo, useState } from "react";
import { api, csvUrl, friendlyError, type AuditEvent } from "@/lib/api";
import { fmtDateTimeBR } from "@/lib/format";
import { translateAuditAction, translateEntityType } from "@/lib/i18n";

export default function AuditLogs() {
  const [rows, setRows] = useState<AuditEvent[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    setErr(null);
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.toString();
    api
      .get<{ items: AuditEvent[] }>(`/audit-logs${qs ? `?${qs}` : ""}`)
      .then((r) => setRows(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [from, to]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.actor, r.entityType, r.entityId, r.action, r.reason ?? ""].some((s) =>
        s.toLowerCase().includes(q),
      ),
    );
  }, [rows, filter]);

  const csvParams = new URLSearchParams();
  if (from) csvParams.set("from", from);
  if (to) csvParams.set("to", to);
  const csvHref = csvUrl(`/audit-logs${csvParams.toString() ? `?${csvParams.toString()}` : ""}`);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Log de auditoria</h1>
        <a className="btn" href={csvHref}>Exportar CSV</a>
      </div>

      <div className="banner banner-info">
        Trilha completa de auditoria do produto: cada operação que alterou estado
        (fechamentos, eventos, preços, negócios, cancelamentos) gera um registro
        com ator, motivo e os snapshots <em>antes</em>/<em>depois</em> do objeto.
      </div>

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <div className="panel-pad" style={{ borderBottom: "1px solid var(--border)", display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="muted" style={{ fontSize: 11 }}>De (dia útil)</span>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="muted" style={{ fontSize: 11 }}>Até (dia útil)</span>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, minWidth: 280 }}>
            <span className="muted" style={{ fontSize: 11 }}>Busca livre</span>
            <input
              className="input"
              placeholder="Filtrar por ator / entidade / ação / motivo…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          <span className="muted">{filtered.length} de {rows.length}</span>
          {(from || to || filter) && (
            <button
              className="btn"
              onClick={() => { setFrom(""); setTo(""); setFilter(""); }}
              type="button"
            >
              Limpar filtros
            </button>
          )}
        </div>
        <table className="data">
          <thead>
            <tr>
              <th style={{ width: 24 }}></th>
              <th>Quando</th>
              <th>Ator</th>
              <th>Entidade</th>
              <th>Ação</th>
              <th>Motivo</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const isOpen = expanded === r.id;
              const hasDetail = r.before != null || r.after != null;
              return (
                <Fragment key={r.id}>
                  <tr>
                    <td style={{ textAlign: "center" }}>
                      {hasDetail ? (
                        <button
                          className="btn"
                          style={{ padding: "2px 8px", fontSize: 12 }}
                          onClick={() => setExpanded(isOpen ? null : r.id)}
                          title={isOpen ? "Ocultar detalhe" : "Ver detalhe"}
                          type="button"
                        >
                          {isOpen ? "−" : "+"}
                        </button>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>{fmtDateTimeBR(r.createdAt)}</td>
                    <td>{r.actor}</td>
                    <td>
                      <div>{translateEntityType(r.entityType)}</div>
                      <div className="mono muted" style={{ fontSize: 10 }}>{r.entityId.slice(0, 12)}…</div>
                    </td>
                    <td>
                      <span className="tag tag-info" title={r.action}>
                        {translateAuditAction(r.action)}
                      </span>
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>{r.reason ?? "—"}</td>
                  </tr>
                  {isOpen && hasDetail && (
                    <tr>
                      <td colSpan={6} style={{ background: "var(--bg-soft, #fafbff)", padding: 12 }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                          <DiffPanel title="Antes" data={r.before} />
                          <DiffPanel title="Depois" data={r.after} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filtered.length === 0 && (
              <tr><td colSpan={6} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Sem eventos de auditoria no período selecionado.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DiffPanel({ title, data }: { title: string; data: unknown }) {
  if (data == null) {
    return (
      <div>
        <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>
          {title}
        </div>
        <div className="muted" style={{ fontSize: 12 }}>— sem snapshot —</div>
      </div>
    );
  }
  const entries = Object.entries(data as Record<string, unknown>);
  return (
    <div>
      <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>
        {title}
      </div>
      <table className="data" style={{ fontSize: 12 }}>
        <tbody>
          {entries.map(([k, v]) => (
            <tr key={k}>
              <td className="muted" style={{ width: "40%", verticalAlign: "top" }}>{k}</td>
              <td className="mono" style={{ wordBreak: "break-word" }}>
                {v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v)}
              </td>
            </tr>
          ))}
          {entries.length === 0 && (
            <tr><td className="muted">— vazio —</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
