import {
  db,
  products,
  openingBalances,
  cashAccounts,
  assetPositions,
  assets,
  assetPrices,
  investmentRequests,
  redemptionRequests,
  pendingInvestmentAllocations,
  navSnapshots,
  navBreakdownLines,
  cotaHistory,
  calculationRuns,
  feeProvisions,
  feePayments,
  redemptionPayables,
  unitLedger,
  dailyClosings,
  businessCalendar,
} from "@workspace/db";
import { and, eq, isNull } from "drizzle-orm";
import {
  runClosing,
  ENGINE_VERSION,
  type ClosingInput,
  type ClosingOutput,
  D,
  previousBusinessDayBefore,
} from "@workspace/calc";
import { syncSnapshotFromLedger } from "./ledger";
import { lockProduct, lockProductDate } from "./locks";
import { seedPayoutsForClosing } from "./redemption-payouts";
import { onPayableCreatedFromClosing } from "./liquidity-planning";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbOrTx = typeof db | Tx;

export type RunClosingParams = {
  productId: string; // internal uuid
  businessDate: string;
  dryRun?: boolean;
  actor?: string;
};

export type RunClosingResult = ClosingOutput & {
  inputHash: string;
  outputHash: string;
  persisted: boolean;
  status: "closed" | "dry_run" | "blocked" | "already_closed";
};

// Thrown when a closing is attempted out of chronological order — i.e. the
// previous business day has not been closed yet. Carries the offending
// previous business date so the API can surface an actionable message.
export class ClosingSequenceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly previousBusinessDate: string,
  ) {
    super(message);
  }
}

export const loadClosingInput = async (
  params: { productId: string; businessDate: string },
  exec: DbOrTx = db,
): Promise<ClosingInput> => {
  const product = (
    await exec.select().from(products).where(eq(products.id, params.productId)).limit(1)
  )[0];
  if (!product) throw new Error(`product ${params.productId} not found`);

  // Previous post-batch NAV: from previous nav_snapshot, or fallback to opening balance.
  const prevSnapshots = await exec
    .select()
    .from(navSnapshots)
    .where(eq(navSnapshots.productId, params.productId));
  const earlierSnapshots = prevSnapshots
    .filter((s) => s.businessDate < params.businessDate)
    .sort((a, b) => (a.businessDate < b.businessDate ? 1 : -1));
  let previousPostBatchEconomicNav: string;
  let unitsOutstandingBeforeBatch: string;
  let previousOfficialCota: string;
  if (earlierSnapshots[0]) {
    // Sequential-closing guard: never fall back to an arbitrary earlier
    // snapshot when there is a gap. The closing must consume the snapshot of
    // the immediately preceding business day; if that day was not closed, the
    // chain is broken and we must refuse instead of silently corrupting the
    // NAV continuity.
    const calRows = await exec.select().from(businessCalendar);
    const calendar: Record<string, boolean> = {};
    for (const r of calRows) calendar[r.date] = r.isBusinessDay;
    const previousBusinessDate = previousBusinessDayBefore(params.businessDate, calendar);
    if (earlierSnapshots[0].businessDate !== previousBusinessDate) {
      throw new ClosingSequenceError(
        "previous_business_day_not_closed",
        `O dia útil anterior (${previousBusinessDate}) ainda não foi fechado. Feche os dias úteis em ordem cronológica antes de fechar ${params.businessDate}.`,
        previousBusinessDate,
      );
    }
    previousPostBatchEconomicNav = earlierSnapshots[0].postBatchEconomicNav;
    unitsOutstandingBeforeBatch = earlierSnapshots[0].unitsOutstandingAfterBatch;
    previousOfficialCota = earlierSnapshots[0].officialCota;
  } else {
    const ob = (
      await exec
        .select()
        .from(openingBalances)
        .where(eq(openingBalances.productId, params.productId))
    )[0];
    if (!ob) throw new Error("no prior nav snapshot or opening balance");
    previousPostBatchEconomicNav = ob.openingPostBatchEconomicNav;
    unitsOutstandingBeforeBatch = ob.openingUnitsOutstanding;
    previousOfficialCota = ob.openingCota;
  }

  const cashRows = await exec
    .select()
    .from(cashAccounts)
    .where(eq(cashAccounts.productId, params.productId));
  const cashByAccount = cashRows.map((c) => ({ accountName: c.name, amount: c.currentBalance }));

  const posRows = await exec
    .select({
      productId: assetPositions.productId,
      assetId: assetPositions.assetId,
      quantity: assetPositions.quantity,
      ticker: assets.ticker,
    })
    .from(assetPositions)
    .innerJoin(assets, eq(assetPositions.assetId, assets.id))
    .where(eq(assetPositions.productId, params.productId));
  const assetPositionsInput = await Promise.all(
    posRows.map(async (p) => {
      const price = (
        await exec
          .select()
          .from(assetPrices)
          .where(and(eq(assetPrices.assetId, p.assetId), eq(assetPrices.businessDate, params.businessDate)))
          .limit(1)
      )[0];
      return {
        ticker: p.ticker,
        quantity: p.quantity,
        closePriceD: price?.closePrice ?? null,
      };
    }),
  );

  const allAlloc = await exec
    .select()
    .from(pendingInvestmentAllocations)
    .where(
      and(
        eq(pendingInvestmentAllocations.productId, params.productId),
        isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
      ),
    );
  const pendingAllocations = allAlloc.map((a) => ({
    investmentRequestId: a.investmentRequestId,
    allocationType: a.allocationType as "cash" | "asset",
    amountBrlAtAllocation: a.amountBrlAtAllocation,
    assetTicker: a.assetTicker,
    assetQuantity: a.assetQuantity,
  }));

  const invs = await exec
    .select()
    .from(investmentRequests)
    .where(
      and(
        eq(investmentRequests.productId, params.productId),
        eq(investmentRequests.cotizationBusinessDate, params.businessDate),
        eq(investmentRequests.status, "pending_cotization"),
      ),
    );
  const investmentsToCotize = invs.map((i) => ({
    id: i.id,
    brlAmount: i.brlAmount,
    fxPartnerUserId: i.fxPartnerUserId,
  }));

  const reds = await exec
    .select()
    .from(redemptionRequests)
    .where(
      and(
        eq(redemptionRequests.productId, params.productId),
        eq(redemptionRequests.cotizationBusinessDate, params.businessDate),
        eq(redemptionRequests.status, "blocked"),
      ),
    );
  const redemptionsToCotize = reds.map((r) => ({
    id: r.id,
    unitsBlocked: r.unitsRequested,
    fxPartnerUserId: r.fxPartnerUserId,
  }));

  const openPayables = await exec
    .select()
    .from(redemptionPayables)
    .where(
      and(
        eq(redemptionPayables.productId, params.productId),
        eq(redemptionPayables.status, "open"),
      ),
    );
  const existingRedemptionsPayable = openPayables
    .reduce((acc, p) => acc + Number(p.brlAmount), 0)
    .toFixed(2);

  const priorProvisions = await exec
    .select()
    .from(feeProvisions)
    .where(eq(feeProvisions.productId, params.productId));
  const accruedBeforeToday = priorProvisions
    .filter((p) => p.businessDate < params.businessDate)
    .reduce((acc, p) => acc + Number(p.provisionAmount), 0);
  // Sum ALL payments: cash.currentBalance also reflects all payments (debits
  // land immediately on payment creation), so payable must mirror that to keep
  // the cash↔payable identity inside a single closing snapshot. Closings are
  // run exactly once per (product, businessDate) — enforced upstream — so we
  // do not need to reconstruct a historical-as-of payable view.
  const paymentsRows = await exec
    .select()
    .from(feePayments)
    .where(eq(feePayments.productId, params.productId));
  const paidTotal = paymentsRows.reduce((acc, p) => acc + Number(p.amount), 0);
  const existingFeePayable = Math.max(0, accruedBeforeToday - paidTotal).toFixed(2);

  return {
    engineVersion: ENGINE_VERSION,
    productId: params.productId,
    businessDate: params.businessDate,
    product: {
      id: product.id,
      feeRateAnnual: product.feeRateAnnual,
      feeBasisDays: product.feeBasisDays,
    },
    previousPostBatchEconomicNav,
    previousOfficialCota,
    unitsOutstandingBeforeBatch,
    cashByAccount,
    assetPositions: assetPositionsInput,
    pendingAllocations,
    existingFeePayable,
    existingCostsPayable: "0",
    existingTaxesPayable: "0",
    existingRedemptionsPayable,
    investmentsToCotize,
    redemptionsToCotize,
  };
};

export const runAndPersistClosing = async (
  params: RunClosingParams,
): Promise<RunClosingResult> => {
  return db.transaction(async (tx) => {
    // 1a) Product-global lock — serializes with fee payments (which touch
    //     shared fee/cash state regardless of business_date). Must be taken
    //     BEFORE the (product, date) lock to preserve global lock ordering.
    await lockProduct(tx, params.productId);
    // 1b) Single-writer guarantee for (product, businessDate). Any concurrent
    //     closing or mutation targeting this same (product, businessDate) will
    //     wait until this transaction commits or rolls back.
    await lockProductDate(tx, params.productId, params.businessDate);

    // 2) Idempotency: if this date is already closed, do not re-run.
    const [existingClosing] = await tx
      .select()
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.productId, params.productId),
          eq(dailyClosings.businessDate, params.businessDate),
        ),
      )
      .limit(1);
    if (existingClosing && existingClosing.status === "closed" && !params.dryRun) {
      const [snap] = await tx
        .select()
        .from(navSnapshots)
        .where(
          and(
            eq(navSnapshots.productId, params.productId),
            eq(navSnapshots.businessDate, params.businessDate),
          ),
        )
        .limit(1);
      const [run] = existingClosing.calculationRunId
        ? await tx
            .select()
            .from(calculationRuns)
            .where(eq(calculationRuns.id, existingClosing.calculationRunId))
            .limit(1)
        : [undefined];
      if (snap) {
        return {
          engineVersion: run?.engineVersion ?? ENGINE_VERSION,
          productId: params.productId,
          businessDate: params.businessDate,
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
          blockingValidations:
            (run?.blockingValidations as Array<{ code: string; message: string }>) ?? [],
          cotizedInvestments: [],
          cotizedRedemptions: [],
          inputHash: run?.inputHash ?? "",
          outputHash: run?.outputHash ?? "",
          persisted: false,
          status: "already_closed" as const,
        };
      }
    }

    // 3) Load input, run engine, optionally persist — all inside the same tx.
    const input = await loadClosingInput(
      { productId: params.productId, businessDate: params.businessDate },
      tx,
    );
    const { output, inputHash, outputHash } = runClosing(input);
    const isBlocked = output.blockingValidations.length > 0;
    const dryRun = !!params.dryRun;

    if (isBlocked || dryRun) {
      await tx.insert(calculationRuns).values({
        productId: params.productId,
        businessDate: params.businessDate,
        kind: dryRun ? "dry_run" : "closing",
        engineVersion: output.engineVersion,
        inputSnapshot: input as unknown as object,
        outputSnapshot: output as unknown as object,
        inputHash,
        outputHash,
        navBreakdown: { reconciliation: output.reconciliation } as object,
        warnings: output.warnings,
        blockingValidations: output.blockingValidations,
        status: isBlocked ? "blocked" : "succeeded",
        finishedAt: new Date(),
        startedBy: params.actor ?? "system",
      });
      return {
        ...output,
        inputHash,
        outputHash,
        persisted: false,
        status: isBlocked ? ("blocked" as const) : ("dry_run" as const),
      };
    }

    const [run] = await tx
      .insert(calculationRuns)
      .values({
        productId: params.productId,
        businessDate: params.businessDate,
        kind: "closing",
        engineVersion: output.engineVersion,
        inputSnapshot: input as unknown as object,
        outputSnapshot: output as unknown as object,
        inputHash,
        outputHash,
        navBreakdown: { reconciliation: output.reconciliation } as object,
        warnings: output.warnings,
        blockingValidations: output.blockingValidations,
        status: "succeeded",
        finishedAt: new Date(),
        startedBy: params.actor ?? "system",
      })
      .returning();
    if (!run) throw new Error("failed to insert calculation_run");

    const [snap] = await tx
      .insert(navSnapshots)
      .values({
        productId: params.productId,
        businessDate: params.businessDate,
        preBatchEconomicNav: output.preBatchEconomicNav,
        unitsOutstandingBeforeBatch: output.unitsOutstandingBeforeBatch,
        officialCota: output.officialCota,
        postBatchEconomicNav: output.postBatchEconomicNav,
        unitsOutstandingAfterBatch: output.unitsOutstandingAfterBatch,
        feeProvisionToday: output.feeProvisionToday,
        batchInvestmentAmount: output.batchInvestmentAmount,
        batchUnitsIssued: output.batchUnitsIssued,
        batchRedemptionAmount: output.batchRedemptionAmount,
        batchUnitsBurned: output.batchUnitsBurned,
        redemptionsPayableCreated: output.redemptionsPayableCreated,
        pendingInvestmentExclusionReleased: output.pendingInvestmentExclusionReleased,
      })
      .returning();
    if (!snap) throw new Error("failed to insert nav_snapshot");

    for (const line of output.reconciliation) {
      await tx.insert(navBreakdownLines).values({
        snapshotId: snap.id,
        lineType: line.lineType,
        label: line.label,
        amount: line.amount,
        includedInNav: line.includedInNav,
        relatedEntityType: line.relatedEntityType ?? null,
        relatedEntityId: line.relatedEntityId ?? null,
      });
    }

    await tx.insert(cotaHistory).values({
      productId: params.productId,
      businessDate: params.businessDate,
      cotaValue: output.officialCota,
      unitsOutstandingAfterBatch: output.unitsOutstandingAfterBatch,
      snapshotId: snap.id,
    });

    await tx.insert(feeProvisions).values({
      productId: params.productId,
      businessDate: params.businessDate,
      baseNav: input.previousPostBatchEconomicNav,
      dailyRate: D(output.feeProvisionToday)
        .div(D(input.previousPostBatchEconomicNav).eq(0) ? "1" : input.previousPostBatchEconomicNav)
        .toFixed(20),
      provisionAmount: output.feeProvisionToday,
      snapshotId: snap.id,
    });

    for (const ci of output.cotizedInvestments) {
      await tx
        .update(investmentRequests)
        .set({
          status: "cotized",
          cotizedAt: new Date(),
          cotaUsed: ci.cotaUsed,
          unitsIssued: ci.unitsIssued,
        })
        .where(eq(investmentRequests.id, ci.id));

      await tx.insert(unitLedger).values({
        productId: params.productId,
        fxPartnerUserId: ci.fxPartnerUserId,
        movementType: "issuance",
        unitsDeltaOutstanding: ci.unitsIssued,
        unitsDeltaBlocked: "0",
        businessDate: params.businessDate,
        cotaUsed: ci.cotaUsed,
        relatedEntityType: "investment_request",
        relatedEntityId: ci.id,
        reason: "cotization_issuance",
        createdBy: "system",
      });

      await syncSnapshotFromLedger(tx, params.productId, ci.fxPartnerUserId);

      await tx
        .update(pendingInvestmentAllocations)
        .set({ releasedAtBusinessDate: params.businessDate })
        .where(
          and(
            eq(pendingInvestmentAllocations.investmentRequestId, ci.id),
            isNull(pendingInvestmentAllocations.releasedAtBusinessDate),
          ),
        );
    }

    for (const cr of output.cotizedRedemptions) {
      await tx
        .update(redemptionRequests)
        .set({
          status: "payable_created",
          cotizedAt: new Date(),
          cotaUsed: cr.cotaUsed,
          brlAmountDue: cr.brlAmountDue,
        })
        .where(eq(redemptionRequests.id, cr.id));

      await tx.insert(unitLedger).values({
        productId: params.productId,
        fxPartnerUserId: cr.fxPartnerUserId,
        movementType: "redemption_burn",
        unitsDeltaOutstanding: `-${cr.unitsBurned}`,
        unitsDeltaBlocked: `-${cr.unitsBurned}`,
        businessDate: params.businessDate,
        cotaUsed: cr.cotaUsed,
        relatedEntityType: "redemption_request",
        relatedEntityId: cr.id,
        reason: "cotization_burn",
        createdBy: "system",
      });

      await syncSnapshotFromLedger(tx, params.productId, cr.fxPartnerUserId);

      const [insertedPayable] = await tx
        .insert(redemptionPayables)
        .values({
          productId: params.productId,
          redemptionRequestId: cr.id,
          fxPartnerUserId: cr.fxPartnerUserId,
          brlAmount: cr.brlAmountDue,
          createdAtBusinessDate: params.businessDate,
          status: "open",
        })
        .returning();
      // Phase 4: lock in the final BRL amount on the liquidity plan and flip
      // any planned bridge allocations to 'used'. No NAV/cota writes.
      if (insertedPayable) {
        await onPayableCreatedFromClosing(
          tx,
          params.productId,
          cr.id,
          insertedPayable.id,
          insertedPayable.brlAmount,
        );
      }
    }

    // Phase 4: seed one fx_partner_payouts row per newly created payable in
    // ready_to_send state. Idempotent.
    await seedPayoutsForClosing(tx, params.productId, params.businessDate);

    await tx
      .insert(dailyClosings)
      .values({
        productId: params.productId,
        businessDate: params.businessDate,
        status: "closed",
        closedBy: params.actor ?? "system",
        closedAt: new Date(),
        calculationRunId: run.id,
      })
      .onConflictDoUpdate({
        target: [dailyClosings.productId, dailyClosings.businessDate],
        set: {
          status: "closed",
          closedBy: params.actor ?? "system",
          closedAt: new Date(),
          calculationRunId: run.id,
        },
      });

    return {
      ...output,
      inputHash,
      outputHash,
      persisted: true,
      status: "closed" as const,
    };
  });
};
