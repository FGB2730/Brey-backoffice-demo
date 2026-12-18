import { db, businessCalendar, dailyClosings } from "@workspace/db";
import { sql, and, eq, lte, desc, inArray } from "drizzle-orm";
import type { BusinessDayMap } from "@workspace/calc";

export type BusinessDayEntry = {
  date: string;
  isBusinessDay: boolean;
  note?: string | null;
};

// Thrown when a calendar edit would change the business-day status of a date
// that already belongs to a closed period.
export class CalendarValidationError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export const upsertBusinessDays = async (entries: BusinessDayEntry[]): Promise<number> => {
  if (entries.length === 0) return 0;
  return db.transaction(async (tx) => {
    // Guard: flipping is_business_day for a date that is on or before the
    // closed frontier would retroactively change closing sequencing and the
    // event date-classification used by snapshots that are already closed.
    const [frontier] = await tx
      .select({ businessDate: dailyClosings.businessDate })
      .from(dailyClosings)
      .where(eq(dailyClosings.status, "closed"))
      .orderBy(desc(dailyClosings.businessDate))
      .limit(1);
    if (frontier) {
      const dates = entries.map((e) => e.date);
      const existing = await tx
        .select({ date: businessCalendar.date, isBusinessDay: businessCalendar.isBusinessDay })
        .from(businessCalendar)
        .where(
          and(
            lte(businessCalendar.date, frontier.businessDate),
            inArray(businessCalendar.date, dates),
          ),
        );
      const existingMap = new Map(existing.map((r) => [r.date, r.isBusinessDay]));
      for (const e of entries) {
        const prev = existingMap.get(e.date);
        if (prev !== undefined && prev !== e.isBusinessDay) {
          throw new CalendarValidationError(
            "date_already_closed",
            `O dia ${e.date} pertence a um período já fechado e seu status de dia útil não pode ser alterado.`,
          );
        }
      }
    }

    await tx
      .insert(businessCalendar)
      .values(
        entries.map((e) => ({
          date: e.date,
          isBusinessDay: e.isBusinessDay,
          note: e.note ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: businessCalendar.date,
        set: {
          isBusinessDay: sql`excluded.is_business_day`,
          note: sql`excluded.note`,
        },
      });
    return entries.length;
  });
};

export const loadCalendarMap = async (fromDate?: string, toDate?: string): Promise<BusinessDayMap> => {
  const rows = await db.select().from(businessCalendar);
  const map: BusinessDayMap = {};
  for (const r of rows) {
    if (fromDate && r.date < fromDate) continue;
    if (toDate && r.date > toDate) continue;
    map[r.date] = r.isBusinessDay;
  }
  return map;
};
