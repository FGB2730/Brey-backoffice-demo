import { Router, type IRouter, type Response } from "express";
import {
  db,
  cashAccounts,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import {
  getFeeSummary,
  listFeeProvisions,
  listFeePayments,
  listFeeHistory,
  recordFeePayment,
  FeeRevenueError,
} from "../services/fee-revenue";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import { parseBody, feePaymentSchema } from "../lib/validation";

const router: IRouter = Router();

// --- helpers (mirrors patterns in views.ts) ---------------------------------
const csv = (res: Response, filename: string, header: string[], rows: string[][]): void => {
  const esc = (v: string): string => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body =
    header.join(",") +
    "\n" +
    rows.map((r) => r.map(esc).join(",")).join("\n") +
    (rows.length ? "\n" : "");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(body);
};

const requireProductId = (req: { query: Record<string, unknown> }): string | null => {
  const pid = req.query.productId;
  return typeof pid === "string" && pid.length ? pid : null;
};

// --- GET /api/fee/summary?productId=... -------------------------------------
router.get("/fee/summary", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const summary = await getFeeSummary(productId);
  res.json(summary);
});

// --- GET /api/fee/history?productId=... (+ ?format=csv) ---------------------
// Per-day running balance: economicNav, provisionedToday, feePayableAsOfDate,
// navBeforeBreyFee. All running sums computed server-side.
router.get("/fee/history", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await listFeeHistory(productId);
  if (req.query.format === "csv") {
    csv(
      res,
      `fee-history-${productId}.csv`,
      [
        "business_date",
        "economic_nav",
        "provisioned_today",
        "fee_payable_as_of_date",
        "nav_before_brey_fee",
        "closing_id",
      ],
      rows.map((r) => [
        r.businessDate,
        r.economicNav,
        r.provisionedToday,
        r.feePayableAsOfDate,
        r.navBeforeBreyFee,
        r.closingId ?? "",
      ]),
    );
    return;
  }
  res.json({
    items: rows.map((r) => ({
      businessDate: r.businessDate,
      economicNav: r.economicNav,
      provisionedToday: r.provisionedToday,
      feePayableAsOfDate: r.feePayableAsOfDate,
      navBeforeBreyFee: r.navBeforeBreyFee,
      closingId: r.closingId,
    })),
  });
});

// --- GET /api/fee/provisions?productId=... (+ ?format=csv) ------------------
router.get("/fee/provisions", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await listFeeProvisions(productId);
  if (req.query.format === "csv") {
    csv(
      res,
      `fee-provisions-${productId}.csv`,
      ["business_date", "base_nav", "daily_rate", "provision_amount", "snapshot_id"],
      rows.map((r) => [
        r.businessDate,
        r.baseNav,
        r.dailyRate,
        r.provisionAmount,
        r.snapshotId ?? "",
      ]),
    );
    return;
  }
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      businessDate: r.businessDate,
      baseNav: r.baseNav,
      dailyRate: r.dailyRate,
      provisionAmount: r.provisionAmount,
      snapshotId: r.snapshotId,
    })),
  });
});

// --- GET /api/fee/payments?productId=... (+ ?format=csv) --------------------
router.get("/fee/payments", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await listFeePayments(productId);
  if (req.query.format === "csv") {
    csv(
      res,
      `fee-payments-${productId}.csv`,
      [
        "business_date",
        "paid_at",
        "amount",
        "cash_account",
        "note",
        "operator",
        "client_submission_id",
      ],
      rows.map((r) => [
        r.businessDate,
        r.paidAt.toISOString(),
        r.amount,
        r.cashAccountName ?? "",
        r.note ?? "",
        r.createdBy ?? "",
        r.clientSubmissionId,
      ]),
    );
    return;
  }
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      businessDate: r.businessDate,
      paidAt: r.paidAt.toISOString(),
      amount: r.amount,
      cashAccountId: r.cashAccountId,
      cashAccountName: r.cashAccountName,
      note: r.note,
      createdBy: r.createdBy,
      clientSubmissionId: r.clientSubmissionId,
    })),
  });
});

// --- GET /api/cash/accounts?productId=... (lightweight selector source) -----
router.get("/cash/accounts", async (req, res) => {
  const productId = requireProductId(req);
  if (!productId) {
    res.status(400).json({ error: "missing_required_field", message: "productId" });
    return;
  }
  if (!assertProductAccess(productId, res)) return;
  const rows = await db
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, productId))
    .orderBy(cashAccounts.name);
  res.json({
    items: rows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      currentBalance: c.currentBalance,
    })),
  });
});

// --- POST /api/fee/payments -------------------------------------------------
// Body: { productId, amount, cashAccountId, clientSubmissionId,
//         businessDate?, note?, acknowledgedCashShortfall? }
// Admin-only. Role and actor are derived from the trusted operator context
// (req.operator), never from client-supplied headers.
router.post("/fee/payments", requireRole("admin"), async (req, res) => {
  const input = parseBody(res, feePaymentSchema, req.body);
  if (!input) return;
  if (!assertProductAccess(input.productId, res)) return;

  const operator = req.operator!;

  try {
    const result = await recordFeePayment({
      productId: input.productId,
      amount: input.amount,
      cashAccountId: input.cashAccountId,
      clientSubmissionId: input.clientSubmissionId,
      businessDate: input.businessDate,
      note: input.note ?? null,
      acknowledgedCashShortfall: input.acknowledgedCashShortfall === true,
      operatorRole: operator.role,
      operatorActor: operator.email,
    });
    res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      duplicate: result.duplicate,
      payment: {
        ...result.payment,
        paidAt: result.payment.paidAt.toISOString(),
      },
      unpaidBalanceAfter: result.unpaidBalanceAfter,
    });
  } catch (err) {
    if (err instanceof FeeRevenueError) {
      res.status(err.httpStatus).json({ error: err.code, message: err.message });
      return;
    }
    throw err;
  }
});

export default router;
