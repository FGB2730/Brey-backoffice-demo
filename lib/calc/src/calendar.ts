import { formatInTimeZone, toZonedTime } from "date-fns-tz";

export const BRT_TZ = "America/Sao_Paulo";

export type BusinessDayMap = Record<string, boolean>;

/**
 * Convert a UTC ISO timestamp to a YYYY-MM-DD date in Brasília time.
 * End-of-day cutoff is 23:59:59.999 BRT — meaning any timestamp that, when
 * converted to BRT, falls on day X is "received on" X. The first millisecond
 * of X+1 BRT belongs to X+1.
 */
export const brtDateFromUtc = (utcIso: string | Date): string => {
  return formatInTimeZone(new Date(utcIso), BRT_TZ, "yyyy-MM-dd");
};

/**
 * Given a business calendar, return the same date if it is a business day,
 * otherwise the next business day.
 */
export const nextBusinessDayOnOrAfter = (
  date: string,
  calendar: BusinessDayMap,
  maxLookaheadDays = 14,
): string => {
  let cursor = date;
  for (let i = 0; i < maxLookaheadDays; i++) {
    const flag = calendar[cursor];
    if (flag === undefined) {
      throw new Error(`Business calendar missing entry for date ${cursor}`);
    }
    if (flag) return cursor;
    cursor = addDays(cursor, 1);
  }
  throw new Error(`No business day found within ${maxLookaheadDays} days of ${date}`);
};

export const nextBusinessDayAfter = (
  date: string,
  calendar: BusinessDayMap,
  maxLookaheadDays = 14,
): string => nextBusinessDayOnOrAfter(addDays(date, 1), calendar, maxLookaheadDays);

/**
 * Given a business calendar, return the same date if it is a business day,
 * otherwise the most recent business day strictly before it.
 */
export const previousBusinessDayOnOrBefore = (
  date: string,
  calendar: BusinessDayMap,
  maxLookbackDays = 14,
): string => {
  let cursor = date;
  for (let i = 0; i < maxLookbackDays; i++) {
    const flag = calendar[cursor];
    if (flag === undefined) {
      throw new Error(`Business calendar missing entry for date ${cursor}`);
    }
    if (flag) return cursor;
    cursor = addDays(cursor, -1);
  }
  throw new Error(`No business day found within ${maxLookbackDays} days before ${date}`);
};

export const previousBusinessDayBefore = (
  date: string,
  calendar: BusinessDayMap,
  maxLookbackDays = 14,
): string => previousBusinessDayOnOrBefore(addDays(date, -1), calendar, maxLookbackDays);

export const addDays = (yyyyMmDd: string, days: number): string => {
  // Pure string arithmetic on a midnight-UTC date to avoid timezone drift.
  const d = new Date(`${yyyyMmDd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Cotization & payment rules per event kind.
 *
 * BOTH investment and redemption follow the same date logic:
 * - requestBusinessDate (a.k.a. D solicitação): the CALENDAR date in Brasília
 *   time at which the investor submitted the request in FX Partner. This is the
 *   raw event/receipt date and MAY BE a Saturday, Sunday or holiday — it is
 *   NOT rolled forward to the next business day. The DB column is still
 *   named `request_business_date` for backward compatibility but it stores
 *   the actual solicitation calendar date, not necessarily a business day.
 * - cotizationBusinessDate (D cotização): next business day strictly AFTER
 *   the request date. Always a business day. This is the date whose closing
 *   issues units (investments) or burns blocked units + creates the BRL
 *   payable (redemptions). Investments and redemptions MUST NEVER cotize on
 *   the same calendar day they were received.
 * - paymentBusinessDate (D pagamento): next business day strictly AFTER
 *   D cotização. Always a business day.
 *
 * Examples:
 * - Request Fri → cotization Mon → payment Tue.
 * - Request Sat → cotization Mon → payment Tue.
 * - Request Sun → cotization Mon → payment Tue.
 * - Request holiday → cotization next business day → payment next business
 *   day after that.
 */
export type EventDates = {
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  paymentBusinessDate: string;
};

export const classifyEventDates = (
  _kind: "investment" | "redemption",
  receivedAtUtc: string | Date,
  calendar: BusinessDayMap,
): EventDates => {
  // D solicitação = raw BRT calendar date of receipt. May be a weekend or
  // holiday; we intentionally do NOT roll it forward to a business day.
  const requestBusinessDate = brtDateFromUtc(receivedAtUtc);
  // D cotização = next business day strictly after D solicitação.
  const cotizationBusinessDate = nextBusinessDayOnOrAfter(
    addDays(requestBusinessDate, 1),
    calendar,
  );
  // D pagamento = next business day strictly after D cotização.
  const paymentBusinessDate = nextBusinessDayAfter(cotizationBusinessDate, calendar);
  return { requestBusinessDate, cotizationBusinessDate, paymentBusinessDate };
};

export { toZonedTime };
