import { Router, type IRouter } from "express";
import { upsertBusinessDays, loadCalendarMap, CalendarValidationError } from "../services/calendar";
import { requireRole } from "../middlewares/auth";

const router: IRouter = Router();

router.post("/business-days", requireRole("admin"), async (req, res) => {
  const entries = (req.body?.entries ?? []) as Array<{ date: string; isBusinessDay: boolean; note?: string }>;
  try {
    const count = await upsertBusinessDays(entries);
    res.json({ count });
  } catch (e) {
    if (e instanceof CalendarValidationError) {
      res.status(409).json({ error: e.code, message: e.message });
      return;
    }
    throw e;
  }
});

router.get("/business-days", async (req, res) => {
  const from = typeof req.query.from === "string" ? req.query.from : undefined;
  const to = typeof req.query.to === "string" ? req.query.to : undefined;
  const map = await loadCalendarMap(from, to);
  const entries = Object.entries(map)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, isBusinessDay]) => ({ date, isBusinessDay }));
  res.json(entries);
});

export default router;
