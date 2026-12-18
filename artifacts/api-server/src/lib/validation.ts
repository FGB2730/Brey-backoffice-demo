import { z } from "zod";
import type { Response } from "express";
import { D } from "@workspace/calc";

// ---------------------------------------------------------------------------
// Shared primitives. Money/quantities are ALWAYS validated as decimal STRINGS
// and never coerced to JS floats (which would lose precision). Services and the
// DB keep them as strings end-to-end.
// ---------------------------------------------------------------------------
export const zUuid = z.string().uuid({ message: "deve ser um UUID válido" });

export const zIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "deve estar no formato YYYY-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "data inválida");

// Non-negative decimal string: "0", "12", "12.34"
export const zDecimalNonNeg = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "deve ser um número decimal não negativo");

// Strictly positive decimal string.
export const zDecimalPositive = zDecimalNonNeg.refine(
  (v) => Number(v) > 0,
  "deve ser maior que zero",
);

export const zTicker = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .refine((s) => /^[A-Z0-9]{1,20}$/.test(s), "ticker inválido");

const zClientSubmissionId = z.string().min(1).max(200);

const zReceivedAtUtc = z
  .string()
  .min(1)
  .refine((v) => !Number.isNaN(Date.parse(v)), "data/hora inválida");

// ---------------------------------------------------------------------------
// Endpoint schemas
// ---------------------------------------------------------------------------
export const eventSchema = z.object({
  productId: zUuid,
  kind: z.enum(["investment", "redemption"]),
  source: z.string().min(1).max(50).optional(),
  externalEventId: z.string().min(1).max(200),
  transactionId: z.string().max(200).nullish(),
  fxPartnerUserId: z.string().min(1).max(200),
  brlAmount: zDecimalNonNeg.nullish(),
  units: zDecimalNonNeg.nullish(),
  receivedAtUtc: zReceivedAtUtc,
  rawPayload: z.unknown().optional(),
});

export const priceSchema = z.object({
  productId: zUuid.optional(),
  ticker: zTicker,
  businessDate: zIsoDate,
  closePrice: zDecimalPositive,
  source: z.string().max(50).optional(),
});

export const closingRunSchema = z.object({
  productId: zUuid,
  businessDate: zIsoDate,
  dryRun: z.boolean().optional(),
});

export const cashTransferSchema = z.object({
  productId: zUuid,
  fromAccountId: zUuid,
  toAccountId: zUuid,
  amount: zDecimalPositive,
  businessDate: zIsoDate,
  description: z.string().max(500).nullish(),
});

export const feePaymentSchema = z.object({
  productId: zUuid,
  amount: zDecimalPositive,
  cashAccountId: zUuid,
  clientSubmissionId: zClientSubmissionId,
  businessDate: zIsoDate.optional(),
  note: z.string().max(1000).nullish(),
  acknowledgedCashShortfall: z.boolean().optional(),
});

export const tradeSchema = z.object({
  productId: zUuid,
  ticker: zTicker,
  side: z.enum(["buy", "sell"]),
  quantity: zDecimalPositive,
  grossPrice: zDecimalPositive,
  brokerage: zDecimalNonNeg.optional(),
  b3Fees: zDecimalNonNeg.optional(),
  emoluments: zDecimalNonNeg.optional(),
  taxes: zDecimalNonNeg.optional(),
  depositoryFees: zDecimalNonNeg.optional(),
  irrf: zDecimalNonNeg.optional(),
  tradeBusinessDate: zIsoDate,
  brokerageNoteRef: z.string().max(200).nullish(),
  fundedByPendingInvestmentId: z.union([zUuid, z.literal("")]).nullish(),
  brokerCashAccountName: z.string().max(100).optional(),
});

// ---------------------------------------------------------------------------
// Trade cost edit (PATCH /api/trades/:id).
//
// STRICT: only cost legs + reason are accepted. Any protected economic field
// (quantity/grossPrice/side/ticker/tradeBusinessDate/productId/
// fundedByPendingInvestmentId) or any unknown field is rejected with 400.
// At least one editable field beyond `reason` must be present.
// ---------------------------------------------------------------------------
const PROTECTED_TRADE_FIELDS = [
  "quantity",
  "grossPrice",
  "side",
  "ticker",
  "tradeBusinessDate",
  "productId",
  "fundedByPendingInvestmentId",
] as const;

const EDITABLE_COST_KEYS = [
  "brokerage",
  "b3Fees",
  "emoluments",
  "taxes",
  "depositoryFees",
  "irrf",
  "brokerageNoteRef",
] as const;

const zTradeCostMoney = zDecimalNonNeg.refine(
  (value) => /^\d+(\.\d{1,2})?$/.test(value),
  "deve ter no máximo 2 casas decimais",
).refine(
  (value) => D(value).lte("999999999999999999.99"),
  "excede o valor máximo permitido",
);

export const tradeCostEditSchema = z
  .object({
    reason: z.string().trim().min(1, "reason é obrigatório"),
    brokerage: zTradeCostMoney.optional(),
    b3Fees: zTradeCostMoney.optional(),
    emoluments: zTradeCostMoney.optional(),
    taxes: zTradeCostMoney.optional(),
    depositoryFees: zTradeCostMoney.optional(),
    irrf: zTradeCostMoney.optional(),
    brokerageNoteRef: z
      .string()
      .max(200)
      .transform((value) => value.trim() || null)
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const raw = val as Record<string, unknown>;
    // Reject explicit protected fields with a clear message. (.strict()
    // already blocks them as "unrecognized"; this yields a nicer error.)
    for (const f of PROTECTED_TRADE_FIELDS) {
      if (f in raw) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [f],
          message: `campo ${f} não pode ser editado`,
        });
      }
    }
    // Require at least one editable field beyond reason.
    const hasEditable = EDITABLE_COST_KEYS.some((k) => raw[k] !== undefined);
    if (!hasEditable) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["body"],
        message: "informe ao menos um campo editável além de reason",
      });
    }
  });

const PAYOUT_STATUSES = [
  "ready_to_send",
  "sent_to_fx_partner",
  "processing",
  "paid",
  "failed",
  "cancelled",
  "reconciled",
] as const;

export const payoutTransitionSchema = z.object({
  toStatus: z.enum(PAYOUT_STATUSES),
  clientSubmissionId: zClientSubmissionId,
  externalRef: z.string().max(200).optional(),
  paidAmountBrl: zDecimalPositive.optional(),
  cashAccountId: zUuid.optional(),
  bankRef: z.string().max(200).optional(),
  acknowledgedCashShortfall: z.boolean().optional(),
  forceAmountOverride: z.boolean().optional(),
  reconciliationReference: z.string().max(200).optional(),
  forceReconcile: z.boolean().optional(),
  justification: z.string().max(1000).optional(),
  failedReason: z.string().max(1000).optional(),
  cancelledReason: z.string().max(1000).optional(),
  expectedPaymentBusinessDate: zIsoDate.optional(),
  note: z.string().max(1000).optional(),
});

export const payableAmountAdjustmentSchema = z
  .object({
    newAmountBrl: z
      .string()
      .superRefine((value, ctx) => {
        if (!/^\d+\.\d{2}$/.test(value)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "newAmountBrl deve ser numérico e ter duas casas decimais",
          });
          return;
        }
        if (!D(value).gt(0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "newAmountBrl deve ser maior que zero",
          });
        }
      }),
    reason: z.string().trim().min(1, "reason é obrigatório").max(1000),
  })
  .strict();

// ---------------------------------------------------------------------------
// Helper: parse a request body, returning the typed value or sending a 400
// validation_error response. Returns null on failure (caller must `return`).
// ---------------------------------------------------------------------------
export function parseBody<T>(
  res: Response,
  schema: z.ZodType<T>,
  body: unknown,
): T | null {
  const result = schema.safeParse(body);
  if (!result.success) {
    const first = result.error.issues[0];
    const field = first?.path.join(".") || "body";
    res.status(400).json({
      error: "validation_error",
      message: first ? `${field}: ${first.message}` : "Dados inválidos.",
      field,
    });
    return null;
  }
  return result.data;
}
