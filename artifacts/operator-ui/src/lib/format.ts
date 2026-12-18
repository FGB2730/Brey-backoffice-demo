// Pure presentation helpers. NO business logic / no arithmetic that affects values.
// Brazilian Portuguese formatting: thousand-separator "." and decimal-separator ",".

export function fmtMoney(v: string | number | null | undefined, currency = "BRL"): string {
  if (v == null || v === "") return "—";
  const s = typeof v === "number" ? v.toFixed(2) : String(v);
  const [int, fracRaw = ""] = s.replace(/^-/, "").split(".");
  const sign = s.startsWith("-") ? "-" : "";
  const intGrouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  // BRL must always display two decimal places (R$ 0,00 / R$ 9.500,00).
  // Other currencies keep whatever fractional digits the backend sent.
  let frac: string;
  if (currency === "BRL") {
    frac = (fracRaw + "00").slice(0, 2);
  } else {
    frac = fracRaw;
  }
  const fracPart = currency === "BRL" ? `,${frac}` : frac ? `,${frac}` : "";
  return `${sign}${currency === "BRL" ? "R$ " : ""}${intGrouped}${fracPart}`;
}

export function fmtNumber(v: string | null | undefined): string {
  if (v == null || v === "") return "—";
  const [int, frac = ""] = v.replace(/^-/, "").split(".");
  const sign = v.startsWith("-") ? "-" : "";
  const intGrouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${intGrouped}${frac ? "," + frac : ""}`;
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return "—";
  const iso = s.slice(0, 10);
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function fmtDateTime(s: string | null | undefined): string {
  return fmtDateTimeBR(s);
}

// Brazilian datetime: shifts a UTC ISO string to America/Sao_Paulo (UTC-3, no DST since 2019).
export function fmtDateTimeBR(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = local.getUTCFullYear();
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mi = String(local.getUTCMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${mi} (Brasília)`;
}

// Convert a "yyyy-MM-ddTHH:mm" local-Brasília input string into a UTC ISO string
// to send to the backend. Treats the input as -03:00 wall time.
export function brasiliaLocalToUtcIso(local: string): string {
  if (!local) return new Date().toISOString();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return new Date(local).toISOString();
  const [, y, mo, d, h, mi] = m;
  const utcMs = Date.UTC(+y, +mo - 1, +d, +h, +mi) + 3 * 60 * 60 * 1000;
  return new Date(utcMs).toISOString();
}

export function nowBrasiliaLocalInput(): string {
  const now = new Date();
  const local = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = local.getUTCFullYear();
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mi = String(local.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}
