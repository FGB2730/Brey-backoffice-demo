import { Router, type IRouter } from "express";
import { runAndPersistClosing, ClosingSequenceError } from "../services/closing";
import { db, navSnapshots, calculationRuns } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import { parseBody, closingRunSchema } from "../lib/validation";

const router: IRouter = Router();

router.post("/closings/run", requireRole("operator", "admin"), async (req, res) => {
  const input = parseBody(res, closingRunSchema, req.body);
  if (!input) return;
  if (!assertProductAccess(input.productId, res)) return;
  let result;
  try {
    result = await runAndPersistClosing({
      productId: input.productId,
      businessDate: input.businessDate,
      dryRun: !!input.dryRun,
      actor: req.operator?.email ?? "system",
    });
  } catch (e) {
    if (e instanceof ClosingSequenceError) {
      res.status(409).json({
        error: e.code,
        message: e.message,
        previous_business_date: e.previousBusinessDate,
      });
      return;
    }
    throw e;
  }
  if (result.status === "blocked") {
    // Return the full engine result verbatim so the UI can render the same
    // 11-field layout (with whatever values the engine produced before
    // blocking) plus the blocking validations. Use 409 to signal "not
    // committed" while preserving the entire payload.
    res.status(409).json(result);
    return;
  }
  res.json(result);
});

router.get("/closings/:businessDate", async (req, res) => {
  const businessDate = req.params.businessDate;
  const productId = typeof req.query.productId === "string" ? req.query.productId : undefined;
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const [snap] = await db
    .select()
    .from(navSnapshots)
    .where(and(eq(navSnapshots.productId, productId), eq(navSnapshots.businessDate, businessDate)))
    .limit(1);
  if (!snap) {
    res.status(404).json({ error: "closing not found" });
    return;
  }
  const [run] = await db
    .select()
    .from(calculationRuns)
    .where(
      and(
        eq(calculationRuns.productId, productId),
        eq(calculationRuns.businessDate, businessDate),
        eq(calculationRuns.kind, "closing"),
      ),
    )
    .limit(1);
  res.json({
    status: "closed",
    businessDate,
    productId,
    engineVersion: run?.engineVersion ?? "v1.0.0",
    inputHash: run?.inputHash ?? "",
    outputHash: run?.outputHash ?? "",
    preBatchEconomicNav: snap.preBatchEconomicNav,
    unitsOutstandingBeforeBatch: snap.unitsOutstandingBeforeBatch,
    officialCota: snap.officialCota,
    postBatchEconomicNav: snap.postBatchEconomicNav,
    unitsOutstandingAfterBatch: snap.unitsOutstandingAfterBatch,
    feeProvisionToday: snap.feeProvisionToday,
    batchInvestmentAmount: snap.batchInvestmentAmount,
    batchUnitsIssued: snap.batchUnitsIssued,
    batchRedemptionAmount: snap.batchRedemptionAmount,
    batchUnitsBurned: snap.batchUnitsBurned,
    redemptionsPayableCreated: snap.redemptionsPayableCreated,
    pendingInvestmentExclusionReleased: snap.pendingInvestmentExclusionReleased,
    reconciliation: [],
    warnings: (run?.warnings as string[]) ?? [],
    blockingValidations: (run?.blockingValidations as Array<{ code: string; message: string }>) ?? [],
    persisted: true,
  });
});

export default router;
