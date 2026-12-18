import { Router, type IRouter } from "express";
import { requireOperator } from "../middlewares/auth";
import healthRouter from "./health";
import meRouter from "./me";
import businessDaysRouter from "./business-days";
import openingBalancesRouter from "./opening-balances";
import eventsRouter from "./events";
import pricesRouter from "./prices";
import tradesRouter from "./trades";
import closingsRouter from "./closings";
import viewsRouter from "./views";
import listViewsRouter from "./list-views";
import feeRouter from "./fee";
import redemptionPayoutsRouter from "./redemption-payouts";
import cashTransfersRouter from "./cash-transfers";
import operationalExceptionsRouter from "./operational-exceptions";
import devRouter from "./dev";
import fxPartnerRouter from "./fx-partner";
import { createDemoSession } from "../middlewares/demo-session";

const router: IRouter = Router();

router.use(healthRouter);
router.post("/demo/login", (req, res) => {
  const token = createDemoSession(req.body?.username, req.body?.password);
  if (!token) {
    res.status(401).json({ error: "invalid_demo_credentials", message: "Credenciais da demo inválidas." });
    return;
  }
  res.json({ token, username: "demo-operador", role: "admin" });
});
// All routes below require a valid Clerk session mapped to an active operator.
// requireOperator attaches a trusted req.operator (id, email, role, isActive).
router.use(requireOperator);
router.use(fxPartnerRouter);
router.use(meRouter);
router.use(businessDaysRouter);
router.use(openingBalancesRouter);
router.use(eventsRouter);
router.use(pricesRouter);
router.use(tradesRouter);
router.use(closingsRouter);
router.use(viewsRouter);
router.use(listViewsRouter);
router.use(feeRouter);
router.use(redemptionPayoutsRouter);
router.use(cashTransfersRouter);
router.use(operationalExceptionsRouter);
// Dev-only routes (e.g. demo seed). The handler itself short-circuits in
// production, but we only mount it outside production to keep the surface
// minimal.
if (process.env.NODE_ENV !== "production") {
  router.use(devRouter);
}

export default router;
