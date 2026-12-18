import { randomUUID } from "node:crypto";
import { registerEventWithSideEffects } from "./events";

export type FxConfirmationInput = {
  operation: "investment" | "redemption";
  externalEventId: string;
  participantId: string;
  brlAmount?: string | null;
  units?: string | null;
  receivedAtUtc: string;
};

export type FxConfirmation = {
  confirmationId: string;
  status: "confirmed";
  operation: FxConfirmationInput["operation"];
  participantId: string;
  brlAmount: string | null;
  asset: "USDC";
  assetAmount: string | null;
  simulated: true;
  eventId: string;
  dates: {
    requested: string;
    cotization: string;
    settlement: string;
  };
};

const confirmations = new Map<string, FxConfirmation>();

export async function confirmWithMockFxPartner(
  productId: string,
  input: FxConfirmationInput,
): Promise<FxConfirmation> {
  const brlAmount = input.brlAmount ?? null;
  if (input.operation === "investment" && (!brlAmount || Number(brlAmount) <= 0)) {
    throw new Error("brlAmount must be positive for an investment");
  }
  if (input.operation === "redemption" && (!input.units || Number(input.units) <= 0)) {
    throw new Error("units must be positive for a redemption");
  }

  const event = await registerEventWithSideEffects({
    productId,
    kind: input.operation,
    source: "fx-partner",
    externalEventId: input.externalEventId,
    transactionId: `demo-txn-${input.externalEventId}`,
    fxPartnerUserId: input.participantId,
    brlAmount,
    units: input.units ?? null,
    receivedAtUtc: input.receivedAtUtc,
    rawPayload: { simulated: true, asset: "USDC" },
  });
  const confirmation: FxConfirmation = {
    confirmationId: `demo-fx-${randomUUID()}`,
    status: "confirmed",
    operation: input.operation,
    participantId: input.participantId,
    brlAmount,
    asset: "USDC",
    assetAmount: brlAmount ? (Number(brlAmount) / 5).toFixed(6) : null,
    simulated: true,
    eventId: event.id,
    dates: {
      requested: event.requestBusinessDate,
      cotization: event.cotizationBusinessDate,
      settlement: event.paymentBusinessDate,
    },
  };
  confirmations.set(confirmation.confirmationId, confirmation);
  return confirmation;
}

export function getMockFxConfirmation(confirmationId: string): FxConfirmation | null {
  return confirmations.get(confirmationId) ?? null;
}
