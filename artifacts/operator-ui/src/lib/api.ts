const BASE = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const token = window.localStorage.getItem("brey-demo-session");
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    // Network-level failure (server down, DNS, CORS, etc.).
    throw new ApiError(0, "network_error", null);
  }
  if (!res.ok) {
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Response is not JSON (often HTML from a 404 page). Discard the HTML;
      // we never want to surface raw markup to an operator.
      body = null;
    }
    throw new ApiError(res.status, res.statusText, body);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ApiError carries the HTTP status and a parsed JSON body (when available),
// and exposes a Portuguese, operator-friendly message via .friendlyMessage.
// Never use .message in operator-facing UI — that string is for logs only.
export class ApiError extends Error {
  public friendlyMessage: string;
  constructor(public status: number, statusText: string, public data: unknown) {
    super(`API ${status} ${statusText}: ${typeof data === "string" ? data : JSON.stringify(data)}`);
    this.friendlyMessage = friendlyMessageFor(status, data);
  }
}

function friendlyMessageFor(status: number, data: unknown): string {
  // Backend errors return { error: string, message?: string } — surface a
  // domain-specific Portuguese message when we recognize the error code.
  const errCode = typeof data === "object" && data !== null && "error" in data
    ? String((data as { error: unknown }).error)
    : null;

  if (status === 0) {
    return "Não foi possível conectar à API. Verifique sua conexão e tente novamente.";
  }
  if (status === 404) {
    if (errCode === "redemption_not_found") return "Resgate não encontrado.";
    if (errCode === "product_not_found") return "Produto não encontrado. Recarregue a página — o seletor de produto será reinicializado automaticamente.";
    if (errCode === "plan_not_found") return "Plano de liquidez não encontrado. Pode estar desatualizado — clique em 'Atualizar planejamento' para gerá-lo novamente.";
    return "Recurso não encontrado.";
  }
  if (status === 409) {
    if (errCode === "duplicate_event") return "Este evento já foi registrado (ID externo duplicado).";
    if (errCode === "cannot_cancel") return "Não é possível cancelar: o resgate já passou da cotização.";
    if (errCode === "already_closed") return "Este fechamento já foi confirmado anteriormente.";
    if (errCode === "price_exists") return "Já existe um preço para este ativo nesta data. Marque \"sobrescrever\" e informe o motivo.";
    return "Conflito: a operação não pôde ser concluída no estado atual.";
  }
  if (status === 400) {
    const msg = typeof data === "object" && data !== null && "message" in data
      ? String((data as { message: unknown }).message)
      : null;
    if (errCode === "missing_price") return "Falta o preço de fechamento do ativo principal para esta data.";
    if (errCode === "fee_amount_exceeds_payable") return "Valor solicitado excede o saldo da Taxa BREY a pagar.";
    if (errCode === "cash_shortfall_unconfirmed") return "Confirme que entende que o valor é maior que o saldo da conta selecionada.";
    if (errCode === "cash_account_not_found") return "Conta de caixa não encontrada para este produto.";
    if (errCode === "invalid_amount") return "Valor inválido. Informe um número positivo.";
    if (errCode === "missing_business_day") return "Esta data não está marcada como dia útil no calendário. Carregue o calendário até esta data antes de continuar.";
    if (errCode === "no_opening_balance") return "Não há saldo de abertura ou snapshot anterior para esta data.";
    if (errCode === "unknown_fx_partner_user") return "Usuário FX Partner não encontrado para este produto. Selecione um usuário existente ou cadastre o usuário antes de registrar o evento.";
    if (errCode === "insufficient_available_units") return msg ? `Unidades insuficientes para resgate. ${msg}` : "Unidades insuficientes para este resgate.";
    if (errCode === "missing_required_field") return msg ? `Campo obrigatório ausente: ${msg}` : "Campo obrigatório ausente.";
    if (errCode === "asset_not_found") return "Ativo não encontrado para este produto.";
    if (errCode === "product_not_found") return "Produto não encontrado. Recarregue a página — o seletor de produto será reinicializado automaticamente.";
    if (errCode === "pending_investment_not_found") return "Aporte pendente vinculado não encontrado.";
    if (errCode === "invalid_quantity") return "Revise a quantidade: precisa ser um número positivo.";
    if (errCode === "invalid_price") return "Revise o preço bruto: precisa ser um número positivo.";
    if (errCode === "invalid_date") return "Revise a data útil: precisa estar no formato aaaa-mm-dd.";
    if (errCode === "validation_error" && msg) return `Validação: ${msg}`;
    return "Os dados enviados são inválidos. Revise o formulário e tente novamente.";
  }
  if (status === 401 || status === 403) {
    if (errCode === "forbidden_role") return "Apenas administradores podem registrar retiradas da Taxa BREY.";
    return "Sessão expirada ou sem permissão para esta operação.";
  }
  if (status >= 500) {
    return "Ocorreu um erro no servidor. Tente novamente em alguns instantes.";
  }
  return "Não foi possível carregar os dados. Verifique a conexão com a API ou tente novamente.";
}

// Operator-facing helper for any error caught from an api.get/post call.
// Always prefer this over reading .message directly.
export function friendlyError(err: unknown): string {
  if (err instanceof ApiError) return err.friendlyMessage;
  if (err instanceof Error && err.message) {
    // Fetch / runtime errors only — never API errors.
    return "Não foi possível carregar os dados. Verifique a conexão com a API ou tente novamente.";
  }
  return "Ocorreu um erro inesperado.";
}

export const api = {
  get: <T>(p: string) => request<T>(p),
  post: <T>(p: string, body: unknown, headers?: Record<string, string>) =>
    request<T>(p, {
      method: "POST",
      body: JSON.stringify(body),
      headers: headers ?? {},
    }),
  patch: <T>(p: string, body: unknown) =>
    request<T>(p, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  delete: <T = void>(p: string) =>
    request<T>(p, { method: "DELETE" }),
};

export function csvUrl(path: string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${BASE}${path}${sep}format=csv`;
}

// ---------- typed shapes (mirror API responses; no business logic) ----------
export type Product = {
  id: string;
  externalId: string;
  name: string;
  feeRateAnnual: string;
  feeBasisDays: number;
  activeFrom: string;
};

export type ClosingListItem = {
  productId: string;
  businessDate: string;
  status: string;
  closedBy: string | null;
  closedAt: string | null;
  officialCota: string | null;
  postBatchEconomicNav: string | null;
  unitsOutstandingAfterBatch: string | null;
};

export type NavSnapshot = {
  id: string;
  productId: string;
  businessDate: string;
  preBatchEconomicNav: string;
  unitsOutstandingBeforeBatch: string;
  officialCota: string;
  postBatchEconomicNav: string;
  unitsOutstandingAfterBatch: string;
  feeProvisionToday: string;
  batchInvestmentAmount: string;
  batchUnitsIssued: string;
  batchRedemptionAmount: string;
  batchUnitsBurned: string;
  redemptionsPayableCreated: string;
  pendingInvestmentExclusionReleased: string;
  createdAt: string;
};

export type NavBreakdownLine = {
  id: string;
  lineType: string;
  label: string;
  amount: string;
  includedInNav: boolean;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
};

export type CalculationRun = {
  id: string;
  engineVersion: string;
  inputHash: string;
  outputHash: string | null;
  warnings: unknown;
  blockingValidations: unknown;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  startedBy: string | null;
};

export type NavSnapshotDetail = {
  snapshot: NavSnapshot;
  breakdownLines: NavBreakdownLine[];
  calculationRun: CalculationRun | null;
};

export type CotaHistoryRow = {
  productId: string;
  businessDate: string;
  cotaValue: string;
  unitsOutstandingAfterBatch: string;
  snapshotId: string | null;
  postBatchEconomicNav: string | null;
};

export type PositionRow = {
  fxPartnerUserId: string;
  userName: string | null;
  userDocument: string | null;
  unitsTotal: string;
  unitsBlocked: string;
  unitsAvailable: string;
};

export type LedgerMovement = {
  id: string;
  businessDate: string;
  movementType: string;
  unitsDeltaOutstanding: string;
  unitsDeltaBlocked: string;
  cotaUsed: string | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  reason: string | null;
  createdAt: string;
  createdBy: string | null;
};

export type LedgerResponse = {
  fxPartnerUserId: string;
  derived: {
    unitsOutstanding: string;
    unitsBlocked: string;
    unitsAvailable: string;
  };
  movements: LedgerMovement[];
};

export type AuditEvent = {
  id: string;
  actor: string;
  entityType: string;
  entityId: string;
  action: string;
  reason: string | null;
  createdAt: string;
  before?: unknown;
  after?: unknown;
};

export type FxPartnerEvent = {
  id: string;
  kind: "investment" | "redemption";
  source: string;
  externalEventId: string;
  transactionId: string | null;
  fxPartnerUserId: string;
  userName: string | null;
  userDocument: string | null;
  brlAmount: string | null;
  units: string | null;
  receivedAtUtc: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  paymentBusinessDate: string;
  rawPayload: unknown;
  createdAt: string;
};

export type InvestmentRequest = {
  id: string;
  eventId: string;
  fxPartnerUserId: string;
  userName: string | null;
  userDocument: string | null;
  brlAmount: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  status: string;
  cotizedAt: string | null;
  cotaUsed: string | null;
  unitsIssued: string | null;
};

export type RedemptionRequest = {
  id: string;
  eventId: string;
  fxPartnerUserId: string;
  userName: string | null;
  userDocument: string | null;
  unitsRequested: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  paymentBusinessDate: string;
  status: string;
  cotizedAt: string | null;
  cotaUsed: string | null;
  brlAmountDue: string | null;
};

export type PriceRow = {
  id: string;
  ticker: string;
  businessDate: string;
  closePrice: string;
  source: string;
  createdAt: string;
};

export type TradeRow = {
  id: string;
  ticker: string;
  side: "buy" | "sell";
  quantity: string;
  grossPrice: string;
  brokerage: string;
  b3Fees: string;
  emoluments: string;
  taxes: string;
  depositoryFees: string;
  irrf: string;
  tradeBusinessDate: string;
  brokerageNoteRef: string | null;
  canEdit: boolean;
  editBlockedReason: string | null;
  pendingBrokerCashAdjustment: string;
};

export type CashAccountRow = {
  id: string;
  name: string;
  kind: string;
  currentBalance: string;
};

export type PortfolioAsset = {
  ticker: string;
  quantity: string;
  avgCost: string;
  updatedAt: string;
  latestPrice: string | null;
  latestPriceDate: string | null;
};

export type Portfolio = {
  cashAccounts: CashAccountRow[];
  assetPositions: PortfolioAsset[];
};

export type ProductDetail = Product & {
  decimalsCota: number;
  decimalsUnits: number;
};

export type CalendarDay = {
  date: string;
  isBusinessDay: boolean;
  note: string | null;
};

export type ClosingInvestment = {
  id: string;
  investorName: string | null;
  fxPartnerUserId: string;
  brlAmount: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
};

export type ClosingRedemption = {
  id: string;
  investorName: string | null;
  fxPartnerUserId: string;
  unitsRequested: string;
  requestBusinessDate: string;
  cotizationBusinessDate: string;
  paymentBusinessDate: string;
};

export type PendingAllocation = {
  id: string;
  productId: string;
  investmentRequestId: string;
  fxPartnerUserId: string;
  allocationType: "cash" | "asset";
  cashAccountId?: string | null;
  assetTicker?: string | null;
  assetQuantity?: string | null;
  amountBrlAtAllocation: string;
  createdAtBusinessDate: string;
  releasedAtBusinessDate?: string | null;
  reason?: string | null;
};

export type ClosingInputs = {
  productId: string;
  businessDate: string;
  cashAccounts: Array<{ id: string; name: string; kind: string; currentBalance: string }>;
  assetPositions: Array<{ ticker: string; quantity: string; avgCost: string; closePrice: string | null }>;
  pendingAllocations: PendingAllocation[];
  openInvestments: ClosingInvestment[];
  openRedemptions: ClosingRedemption[];
  openRedemptionPayables: Array<Record<string, unknown>>;
  feeProvisions: Array<Record<string, unknown>>;
  feePayments: Array<Record<string, unknown>>;
};

export type PendingOperations = {
  pendingInvestments: { count: number; totalBrl: string };
  pendingRedemptions: { count: number; totalUnits: string };
  cotistasCount: number;
  feeSummary: { totalProvisioned: string; totalPaid: string; payable: string };
};

export type LatestClosingResponse = {
  closed: boolean;
  businessDate?: string;
  closedBy?: string | null;
  closedAt?: string | null;
  officialCota?: string | null;
};

export type ClosingResult = {
  status: "closed" | "dry_run" | "blocked" | "already_closed";
  businessDate: string;
  productId: string;
  engineVersion: string;
  inputHash: string;
  outputHash: string;
  preBatchEconomicNav: string;
  unitsOutstandingBeforeBatch: string;
  officialCota: string;
  postBatchEconomicNav: string;
  unitsOutstandingAfterBatch: string;
  feeProvisionToday: string;
  batchInvestmentAmount: string;
  batchUnitsIssued: string;
  batchRedemptionAmount: string;
  batchUnitsBurned: string;
  redemptionsPayableCreated: string;
  pendingInvestmentExclusionReleased: string;
  reconciliation: Array<{
    label: string;
    amount: string;
    includedInNav: boolean;
    lineType?: string;
    relatedEntityType?: string | null;
    relatedEntityId?: string | null;
  }>;
  warnings: string[];
  blockingValidations: Array<{ code: string; message: string }>;
  persisted: boolean;
};
