// Shared helper: decompose a product's cash situation into the five buckets
// used by Phase 4 across "Planejamento de Liquidez", "Resgates a pagar" and
// "Fila PIX / FX Partner". Single source so the same numbers appear
// identically on every screen.
//
//   caixaFisico                — sum of cash_accounts.currentBalance (all)
//   caixaNavEconomico          — physical minus pending-investment cash not
//                                yet cotized
//   aportePendenteDisponivel   — pending investment cash not yet cotized and
//                                not allocated as bridge
//   aportePendenteUsadoComoPonte
//                              — sum of bridge allocations (planned + used)
//                                whose source investment is still pending
//   This is a READ-ONLY service. It never writes to any table.
import {
  db,
  cashAccounts,
  investmentRequests,
  liquidityBridgeAllocations,
} from "@workspace/db";
import { and, eq, sql, inArray } from "drizzle-orm";

const toCents = (s: string): bigint => {
  const m = /^(-?)(\d+)(?:\.(\d{0,2}))?\d*$/.exec((s ?? "0").trim());
  if (!m) return 0n;
  const sign = m[1] === "-" ? -1n : 1n;
  const whole = BigInt(m[2]);
  const frac = (m[3] ?? "").padEnd(2, "0");
  return sign * (whole * 100n + BigInt(frac));
};

const fromCents = (c: bigint): string => {
  const neg = c < 0n;
  const abs = neg ? -c : c;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
};

export type CashDecomposition = {
  productId: string;
  caixaFisico: string;
  caixaNavEconomico: string;
  aportePendenteDisponivel: string;
  aportePendenteUsadoComoPonte: string;
  freeOperationalCash: string; // alias for use in liquidity formulas
};

export const getCashDecomposition = async (
  productId: string,
): Promise<CashDecomposition> => {
  const accts = await db
    .select({ s: sql<string>`COALESCE(SUM(${cashAccounts.currentBalance}), 0)::text` })
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, productId));
  const caixaFisicoCents = toCents(accts[0]?.s ?? "0");

  // Pending-investment cash = investment_requests with status='pending_cotization'
  // whose BRL has physically arrived. (In MVP we treat all pending_cotization
  // requests as cash already received; the closing engine releases them at
  // cotization.)
  const pendingInv = await db
    .select({
      id: investmentRequests.id,
      brl: investmentRequests.brlAmount,
    })
    .from(investmentRequests)
    .where(
      and(
        eq(investmentRequests.productId, productId),
        eq(investmentRequests.status, "pending_cotization"),
      ),
    );

  let pendingCashTotalCents = 0n;
  for (const r of pendingInv) pendingCashTotalCents += toCents(r.brl);

  // Bridge allocations against those pending investments, planned or used.
  let bridgeAllocatedCents = 0n;
  if (pendingInv.length > 0) {
    const allocs = await db
      .select({
        s: sql<string>`COALESCE(SUM(${liquidityBridgeAllocations.amountBrl}), 0)::text`,
      })
      .from(liquidityBridgeAllocations)
      .where(
        and(
          eq(liquidityBridgeAllocations.productId, productId),
          inArray(
            liquidityBridgeAllocations.investmentRequestId,
            pendingInv.map((r) => r.id),
          ),
          inArray(liquidityBridgeAllocations.status, ["planned", "used"]),
        ),
      );
    bridgeAllocatedCents = toCents(allocs[0]?.s ?? "0");
  }

  const pendingAvailableCents = pendingCashTotalCents - bridgeAllocatedCents;
  const caixaNavCents = caixaFisicoCents - pendingCashTotalCents;
  // freeOperationalCash for liquidity formula = caixa físico − aporte pendente
  // não usado como ponte. (Pending-investment cash that is NOT bridged is
  // still physically present but cannot be spent on a redemption.)
  const freeOpCents = caixaFisicoCents - pendingAvailableCents;

  return {
    productId,
    caixaFisico: fromCents(caixaFisicoCents),
    caixaNavEconomico: fromCents(caixaNavCents),
    aportePendenteDisponivel: fromCents(pendingAvailableCents),
    aportePendenteUsadoComoPonte: fromCents(bridgeAllocatedCents),
    freeOperationalCash: fromCents(freeOpCents),
  };
};

// Per-investment remaining bridgeable amount (used to validate allocations).
export const getPendingInvestmentRemainingBridgeable = async (
  productId: string,
  investmentRequestId: string,
): Promise<{ totalBrl: string; alreadyAllocated: string; remaining: string }> => {
  const [inv] = await db
    .select({ brl: investmentRequests.brlAmount, status: investmentRequests.status })
    .from(investmentRequests)
    .where(
      and(
        eq(investmentRequests.id, investmentRequestId),
        eq(investmentRequests.productId, productId),
      ),
    )
    .limit(1);
  if (!inv) {
    return { totalBrl: "0.00", alreadyAllocated: "0.00", remaining: "0.00" };
  }
  if (inv.status !== "pending_cotization") {
    return {
      totalBrl: inv.brl,
      alreadyAllocated: "0.00",
      remaining: "0.00",
    };
  }
  const allocs = await db
    .select({
      s: sql<string>`COALESCE(SUM(${liquidityBridgeAllocations.amountBrl}), 0)::text`,
    })
    .from(liquidityBridgeAllocations)
    .where(
      and(
        eq(liquidityBridgeAllocations.investmentRequestId, investmentRequestId),
        inArray(liquidityBridgeAllocations.status, ["planned", "used"]),
      ),
    );
  const totalCents = toCents(inv.brl);
  const allocCents = toCents(allocs[0]?.s ?? "0");
  return {
    totalBrl: fromCents(totalCents),
    alreadyAllocated: fromCents(allocCents),
    remaining: fromCents(totalCents - allocCents),
  };
};
