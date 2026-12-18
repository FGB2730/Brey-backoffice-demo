import { useEffect, useState } from "react";
import { api, friendlyError, type CalendarDay } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function CalendarPage() {
  const today = new Date();
  const defaultMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(defaultMonth);
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [editNote, setEditNote] = useState("");

  useEffect(() => {
    const [y, m] = month.split("-").map(Number);
    if (!y || !m) return;
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const to = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    api
      .get<{ items: CalendarDay[] }>(`/calendar?from=${from}&to=${to}`)
      .then((r) => setDays(r.items))
      .catch((e: unknown) => setErr(friendlyError(e)));
  }, [month, reload]);

  async function toggle(d: CalendarDay, note: string | null) {
    try {
      await api.post(`/business-days`, {
        entries: [{ date: d.date, isBusinessDay: !d.isBusinessDay, note }],
      });
      setEditing(null);
      setReload((n) => n + 1);
    } catch (e) {
      alert(friendlyError(e));
    }
  }

  async function saveNote(d: CalendarDay) {
    try {
      await api.post(`/business-days`, {
        entries: [{ date: d.date, isBusinessDay: d.isBusinessDay, note: editNote }],
      });
      setEditing(null);
      setReload((n) => n + 1);
    } catch (e) {
      alert(friendlyError(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 className="h1">Calendário B3</h1>
        <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </div>

      <div className="banner banner-info">
        Dias úteis e não úteis usados pelo engine para determinar D, D+1 e janelas
        de cotização e pagamento. Edições manuais permitem cadastrar feriados B3 que
        não caem em fim de semana.
      </div>

      {err && <div className="banner">{err}</div>}

      <div className="panel">
        <table className="data">
          <thead>
            <tr>
              <th>Data</th>
              <th>Dia da semana</th>
              <th>Tipo</th>
              <th>Anotação</th>
              <th>Ação</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const dt = new Date(d.date + "T00:00:00Z");
              const dow = dt.getUTCDay();
              const dowName = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"][dow];
              const isWeekend = dow === 0 || dow === 6;
              return (
                <tr key={d.date} style={{ background: !d.isBusinessDay ? "var(--panel-alt)" : undefined }}>
                  <td className="mono">{fmtDate(d.date)}</td>
                  <td className="muted">{dowName}</td>
                  <td>
                    {d.isBusinessDay
                      ? <span className="tag tag-included">dia útil</span>
                      : <span className={`tag ${isWeekend ? "tag-muted" : "tag-warn"}`}>
                          {isWeekend ? "fim de semana" : "feriado / não útil"}
                        </span>}
                  </td>
                  <td>
                    {editing === d.date ? (
                      <input
                        className="input"
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="ex.: Carnaval"
                        style={{ width: 220 }}
                      />
                    ) : (
                      <span className="muted">{d.note ?? "—"}</span>
                    )}
                  </td>
                  <td>
                    {editing === d.date ? (
                      <>
                        <button className="btn" onClick={() => saveNote(d)}>Salvar anotação</button>{" "}
                        <button className="btn" onClick={() => toggle(d, editNote || d.note)}>
                          {d.isBusinessDay ? "Marcar como não útil" : "Marcar como útil"}
                        </button>{" "}
                        <button className="btn" onClick={() => setEditing(null)}>Cancelar</button>
                      </>
                    ) : (
                      <button className="btn" onClick={() => { setEditing(d.date); setEditNote(d.note ?? ""); }}>
                        Editar
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {days.length === 0 && (
              <tr><td colSpan={5} className="muted" style={{ padding: 24, textAlign: "center" }}>
                Sem dias cadastrados para {month}.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
