import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, cashAccounts, fxPartnerPayouts } from "@workspace/db";
import { confirmWithMockFxPartner, getMockFxConfirmation } from "../services/mockFxPartner";
import { getConfiguredProductId, assertProductAccess } from "../middlewares/product-guard";
import { transitionPayout } from "../services/redemption-payouts";

const router = Router();

router.post("/fx-partner/confirmations", async (req, res) => {
  const body = req.body as Record<string, unknown>;
  const operation = body.operation;
  const externalEventId = body.externalEventId;
  const participantId = body.participantId;
  const receivedAtUtc = body.receivedAtUtc;
  if (
    (operation !== "investment" && operation !== "redemption") ||
    typeof externalEventId !== "string" ||
    typeof participantId !== "string" ||
    typeof receivedAtUtc !== "string"
  ) {
    res.status(400).json({ error: "invalid_fx_confirmation" });
    return;
  }
  const productId =
    typeof body.productId === "string" ? body.productId : getConfiguredProductId();
  if (!assertProductAccess(productId, res)) return;
  try {
    const confirmation = await confirmWithMockFxPartner(productId, {
      operation,
      externalEventId,
      participantId,
      brlAmount: typeof body.brlAmount === "string" ? body.brlAmount : null,
      units: typeof body.units === "string" ? body.units : null,
      receivedAtUtc,
    });
    res.status(201).json(confirmation);
  } catch (error) {
    const message = error instanceof Error ? error.message : "invalid event";
    res.status(400).json({ error: "fx_confirmation_rejected", message });
  }
});

router.get("/fx-partner/confirmations/:confirmationId", (req, res) => {
  const confirmation = getMockFxConfirmation(req.params.confirmationId as string);
  if (!confirmation) {
    res.status(404).json({ error: "confirmation_not_found" });
    return;
  }
  res.json(confirmation);
});

router.post("/fx-partner/payouts/:payoutId/confirm", async (req, res) => {
  const payoutId = req.params.payoutId as string;
  const [payout] = await db
    .select()
    .from(fxPartnerPayouts)
    .where(eq(fxPartnerPayouts.id, payoutId))
    .limit(1);
  if (!payout) {
    res.status(404).json({ error: "payout_not_found" });
    return;
  }
  if (!assertProductAccess(payout.productId, res)) return;
  if (payout.expectedPaymentBusinessDate > new Date().toISOString().slice(0, 10)) {
    res.status(409).json({ error: "payment_not_due", expectedPaymentBusinessDate: payout.expectedPaymentBusinessDate });
    return;
  }
  const [bank] = await db
    .select()
    .from(cashAccounts)
    .where(and(eq(cashAccounts.productId, payout.productId), eq(cashAccounts.kind, "bank")))
    .limit(1);
  if (!bank) {
    res.status(409).json({ error: "demo_bank_account_missing" });
    return;
  }

  try {
    let current = payout.status;
    if (current === "ready_to_send") {
      await transitionPayout({
        payoutId,
        toStatus: "sent_to_fx_partner",
        clientSubmissionId: `demo-fx-${payoutId}-sent`,
        operatorRole: "admin",
        operatorActor: req.operator!.email,
        externalRef: `DEMO-FX-${payoutId.slice(0, 8)}`,
      });
      current = "sent_to_fx_partner";
    }
    if (current === "sent_to_fx_partner") {
      await transitionPayout({
        payoutId,
        toStatus: "processing",
        clientSubmissionId: `demo-fx-${payoutId}-processing`,
        operatorRole: "admin",
        operatorActor: req.operator!.email,
      });
      current = "processing";
    }
    if (current === "processing") {
      const bankRef = `DEMO-USDC-${payoutId.slice(0, 8)}`;
      await transitionPayout({
        payoutId,
        toStatus: "paid",
        clientSubmissionId: `demo-fx-${payoutId}-paid`,
        operatorRole: "admin",
        operatorActor: req.operator!.email,
        cashAccountId: bank.id,
        paidAmountBrl: payout.brlAmount,
        bankRef,
      });
      await transitionPayout({
        payoutId,
        toStatus: "reconciled",
        clientSubmissionId: `demo-fx-${payoutId}-reconciled`,
        operatorRole: "admin",
        operatorActor: req.operator!.email,
        reconciliationReference: bankRef,
      });
    } else if (current !== "paid" && current !== "reconciled") {
      res.status(409).json({ error: "payout_state_not_supported", status: current });
      return;
    }
    res.json({
      confirmationId: `demo-fx-${payoutId}`,
      payoutId,
      status: "reconciled",
      asset: "USDC",
      brlAmount: payout.brlAmount,
      simulated: true,
    });
  } catch (error) {
    res.status(409).json({
      error: "fx_payment_simulation_failed",
      message: error instanceof Error ? error.message : "payment transition failed",
    });
  }
});

export default router;
