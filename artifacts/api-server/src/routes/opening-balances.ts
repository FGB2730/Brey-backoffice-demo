import { Router, type IRouter } from "express";
import { db, openingBalances, dailyClosings } from "@workspace/db";
import { eq } from "drizzle-orm";
import { loadOpeningBalances, OpeningBalanceValidationError } from "../services/opening";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";

const router: IRouter = Router();

router.get("/opening-balances", async (req, res) => {
  const productId = typeof req.query.productId === "string" ? req.query.productId : null;
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select()
    .from(openingBalances)
    .where(eq(openingBalances.productId, productId));
  const ob = rows[0] ?? null;
  if (!ob) {
    res.json({ exists: false, ob: null });
    return;
  }
  res.json({
    exists: true,
    ob: {
      id: ob.id,
      productId: ob.productId,
      effectiveBusinessDate: ob.effectiveBusinessDate,
      openingCota: ob.openingCota,
      openingUnitsOutstanding: ob.openingUnitsOutstanding,
      openingPostBatchEconomicNav: ob.openingPostBatchEconomicNav,
      openingFeePayable: ob.openingFeePayable,
      openingResidual: ob.openingResidual,
      notes: ob.notes,
      createdAt: ob.createdAt.toISOString(),
    },
  });
});

// DELETE is only allowed when no closings have been persisted yet for the product.
// This lets an operator correct a wrong opening balance before the fund's first close.
router.delete("/opening-balances", requireRole("admin"), async (req, res) => {
  const productId = typeof req.query.productId === "string" ? req.query.productId : null;
  if (!productId) {
    res.status(400).json({ error: "productId query parameter required" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  // Guard: refuse if any confirmed closing already exists.
  const closings = await db
    .select({ productId: dailyClosings.productId })
    .from(dailyClosings)
    .where(eq(dailyClosings.productId, productId))
    .limit(1);
  if (closings.length > 0) {
    res.status(409).json({
      error: "closings_exist",
      message: "Existem fechamentos confirmados para este produto. O saldo de abertura não pode ser substituído após o primeiro fechamento.",
    });
    return;
  }
  await db.delete(openingBalances).where(eq(openingBalances.productId, productId));
  res.status(204).end();
});

router.post("/opening-balances", requireRole("admin"), async (req, res) => {
  const rawBody = req.body as Record<string, unknown>;
  const bodyProductId = typeof rawBody?.productId === "string" ? rawBody.productId : null;
  if (bodyProductId && !assertProductAccess(bodyProductId, res)) return;
  try {
    const ob = await loadOpeningBalances(req.body);
    res.json({
      id: ob.id,
      productId: ob.productId,
      effectiveBusinessDate: ob.effectiveBusinessDate,
      openingCota: ob.openingCota,
      openingUnitsOutstanding: ob.openingUnitsOutstanding,
      openingPostBatchEconomicNav: ob.openingPostBatchEconomicNav,
      openingFeePayable: ob.openingFeePayable,
      openingResidual: ob.openingResidual,
      notes: ob.notes,
    });
  } catch (e) {
    if (e instanceof OpeningBalanceValidationError) {
      res.status(409).json({ error: e.code, message: e.message });
      return;
    }
    throw e;
  }
});

export default router;
