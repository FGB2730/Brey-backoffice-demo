// Slice 4 — Outbound call to FX Partner's payment endpoint (claim/pay).
//
// SAFETY MODEL — three-position switch FX_PARTNER_PAYOUT_MODE (Secrets):
//   off  (default) : NEVER performs any HTTP call. Returns a clearly-marked
//                    simulated PIX (simulated: true) with obviously-fake values.
//   dev            : calls {FX_PARTNER_API_BASE_URL}/api/investment/claim/pay.
//   live           : calls the production base URL (FX_PARTNER_API_BASE_URL).
// Any missing/unreadable/garbage value is treated as "off". Nothing in code
// may flip the mode — it is read from the environment on every call.
//
// FX_PARTNER_API_KEY is read only from the environment and NEVER logged. If mode
// is dev/live and the key is unset we fail closed (no unauthenticated call).
//
// This module performs NO database writes and NO payout transitions. It only
// fetches PIX data. Marking a payout paid remains exclusively the job of the
// existing transitionPayout() (see services/redemption-payouts.ts).
import { logger } from "../lib/logger";

export type FxPartnerPayoutMode = "off" | "dev" | "live";

export const resolveFxPartnerPayoutMode = (): FxPartnerPayoutMode => {
  try {
    const raw = (process.env.FX_PARTNER_PAYOUT_MODE ?? "").trim().toLowerCase();
    if (raw === "dev" || raw === "live") return raw;
    return "off";
  } catch {
    return "off";
  }
};

// Log the resolved mode (only the mode — never the key) at startup.
export const logFxPartnerPayoutModeAtStartup = (): void => {
  logger.info(
    { fxPartnerPayoutMode: resolveFxPartnerPayoutMode() },
    "fx-partner payout mode resolved",
  );
};

export class FxPartnerClaimPayError extends Error {
  constructor(
    public code: string,
    message: string,
    public httpStatus = 502,
  ) {
    super(message);
    this.name = "FxPartnerClaimPayError";
  }
}

export type FxPartnerPixData = {
  pixCode: string;
  pixQrCode: string | null;
  amount: string | null;
  finalCryptoAmount: string | null;
  currency: string | null;
  simulated: boolean;
  mode: FxPartnerPayoutMode;
  fetchedAt: string; // ISO — UI computes the 5-minute validity from this.
};

// ---------------------------------------------------------------------------
// Test seam: outbound HTTP is injectable so tests can assert ZERO calls in
// off-mode and simulate envelopes/network failures without touching the
// network. Outside NODE_ENV=test the real fetch is always used.
type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

let testFetch: FetchLike | null = null;

export const setFxPartnerFetchForTests = (f: FetchLike | null): void => {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setFxPartnerFetchForTests is test-only");
  }
  testFetch = f;
};

const getFetch = (): FetchLike => {
  if (process.env.NODE_ENV === "test" && testFetch) return testFetch;
  return fetch as unknown as FetchLike;
};

const TIMEOUT_MS = 10_000;

const asStringOrNull = (v: unknown): string | null =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : null;

// ---------------------------------------------------------------------------
export const fxPartnerClaimPay = async (
  transactionId: string,
  amountBrl: string,
): Promise<FxPartnerPixData> => {
  const amount =
    typeof amountBrl === "string" && amountBrl.trim()
      ? Number(amountBrl)
      : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new FxPartnerClaimPayError(
      "fx_partner_amount_invalid",
      "Valor do payable inválido para envio ao Parceiro de câmbio (FX Partner).",
      500,
    );
  }

  const mode = resolveFxPartnerPayoutMode();

  // OFF — short-circuit BEFORE any HTTP machinery. It is impossible for a
  // request to reach FX Partner in this branch (asserted by tests).
  if (mode === "off") {
    return {
      pixCode: `SIMULATED-PIX-DO-NOT-PAY-${transactionId}`,
      pixQrCode: null,
      amount: null,
      finalCryptoAmount: null,
      currency: "BRL",
      simulated: true,
      mode,
      fetchedAt: new Date().toISOString(),
    };
  }

  const apiKey = process.env.FX_PARTNER_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    // Fail closed — never call without auth.
    throw new FxPartnerClaimPayError(
      "fx_partner_api_key_missing",
      `FX_PARTNER_PAYOUT_MODE=${mode} mas FX_PARTNER_API_KEY não está configurada. Nenhuma chamada foi feita.`,
      503,
    );
  }
  const baseUrl = (process.env.FX_PARTNER_API_BASE_URL ?? "").trim().replace(/\/$/, "");
  if (!baseUrl) {
    throw new FxPartnerClaimPayError(
      "fx_partner_base_url_missing",
      `FX_PARTNER_PAYOUT_MODE=${mode} mas FX_PARTNER_API_BASE_URL não está configurada. Nenhuma chamada foi feita.`,
      503,
    );
  }

  const url = `${baseUrl}/api/investment/claim/pay`;
  const doCall = async (): Promise<{ status: number; body: unknown } | { networkError: string }> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      logger.info(
        { amount, fxPartnerPayoutMode: mode },
        "sending FX Partner claim/pay request",
      );
      const res = await getFetch()(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify({ transactionId, amount }),
        signal: ctrl.signal,
      });
      const body = await res.json().catch(() => null);
      return { status: res.status, body };
    } catch (e) {
      return { networkError: e instanceof Error ? e.message : "network error" };
    } finally {
      clearTimeout(timer);
    }
  };

  // Single bounded retry, ONLY on network error / 5xx. Never on a business
  // rejection (status:false envelope).
  let attempt = await doCall();
  const retryable =
    "networkError" in attempt || ("status" in attempt && attempt.status >= 500);
  if (retryable) {
    attempt = await doCall();
  }

  if ("networkError" in attempt) {
    throw new FxPartnerClaimPayError(
      "fx_partner_network_error",
      "Falha de rede ao contatar o FX Partner (após 1 retentativa).",
      502,
    );
  }
  if (attempt.status >= 500) {
    throw new FxPartnerClaimPayError(
      "fx_partner_server_error",
      `FX Partner retornou erro ${attempt.status} (após 1 retentativa).`,
      502,
    );
  }

  const env = (attempt.body ?? {}) as Record<string, unknown>;
  const success = env.status === true;
  if (!success) {
    const description =
      typeof env.description === "string" && env.description.trim()
        ? env.description
        : `FX Partner recusou a operação (HTTP ${attempt.status}).`;
    throw new FxPartnerClaimPayError("fx_partner_rejected", description, 422);
  }

  const data = (env.data ?? {}) as Record<string, unknown>;
  const pixCode = asStringOrNull(data.pixCode);
  if (!pixCode) {
    throw new FxPartnerClaimPayError(
      "fx_partner_malformed_response",
      "Resposta do Parceiro de câmbio (FX Partner) sem pixCode.",
      502,
    );
  }
  return {
    pixCode,
    pixQrCode: asStringOrNull(data.pixQrCode),
    amount: asStringOrNull(data.amount),
    finalCryptoAmount: asStringOrNull(data.finalCryptoAmount),
    currency: asStringOrNull(data.currency),
    simulated: false,
    mode,
    fetchedAt: new Date().toISOString(),
  };
};
