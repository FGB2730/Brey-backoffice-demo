// Pure presentation translation maps for technical enum/status values that
// the engine and database emit in English. UI surfaces always use the
// translated form; raw values may appear in monospace/details views.

export function translateLineType(t: string | null | undefined): string {
  if (!t) return "—";
  const map: Record<string, string> = {
    physical_cash: "caixa físico",
    physical_asset_mtm: "ativo a mercado (físico)",
    liability_fee_payable: "passivo · taxa a pagar",
    cash: "caixa",
    bank_cash: "caixa em banco",
    broker_cash: "caixa em corretora",
    transitional_cash: "caixa em trânsito",
    residual_cash: "caixa residual",
    asset: "ativo",
    asset_position: "posição de ativo",
    asset_mtm: "ativo a mercado",
    lfts11_mtm: "LFTS11 (a mercado)",
    pending_investment_exclusion: "exclusão de aporte pendente",
    pending_allocation: "alocação pendente",
    redemption_payable: "resgate a pagar",
    fee_provision: "provisão de taxa",
    fee_payable: "taxa a pagar",
    investment_batch: "lote de aportes",
    redemption_batch: "lote de resgates",
    liability: "passivo",
  };
  return map[t] ?? t;
}

export function translateLineLabel(label: string | null | undefined): string {
  if (!label) return "—";
  // Replace common English label fragments with Portuguese equivalents.
  return label
    .replace(/^Cash: /i, "Caixa · ")
    .replace(/^Asset MTM:?/i, "Ativo a mercado")
    .replace(/^Liability:?/i, "Passivo")
    .replace(/Main Bank/gi, "Banco principal")
    .replace(/Transitional Investments?/gi, "Investimentos em trânsito")
    .replace(/Residual Cash/gi, "Caixa residual")
    .replace(/^Fee Payable/i, "Taxa a pagar")
    .replace(/^Fee Provision/i, "Provisão de taxa");
}

export function translateClosingStatus(s: string | null | undefined): string {
  if (!s) return "—";
  switch (s) {
    case "closed": return "fechado";
    case "open": return "aberto";
    case "dry_run": return "simulação";
    case "blocked": return "bloqueado";
    case "already_closed": return "já fechado";
    default: return s;
  }
}

export function translateEventKind(k: string): string {
  switch (k) {
    case "investment": return "aporte";
    case "redemption": return "resgate";
    default: return k;
  }
}

export function translateInvestmentStatus(s: string): string {
  switch (s) {
    case "received": return "recebido";
    case "pending_cotization": return "aguardando cotização";
    case "cotized": return "cotizado";
    case "rejected": return "rejeitado";
    default: return s;
  }
}

export function translateRedemptionStatus(s: string): string {
  switch (s) {
    case "received": return "recebido";
    case "blocked": return "cotas bloqueadas";
    case "cotized": return "cotizado";
    case "payable_created": return "a pagar";
    case "paid": return "pago";
    case "reconciled": return "reconciliado";
    case "cancelled": return "cancelado";
    default: return s;
  }
}

export function translateMovementType(t: string): string {
  switch (t) {
    case "opening_balance": return "saldo de abertura";
    case "issuance": return "emissão";
    case "block": return "bloqueio";
    case "unblock": return "desbloqueio";
    case "redemption_burn": return "queima por resgate";
    case "adjustment": return "ajuste";
    default: return t;
  }
}

export function translateAuditAction(a: string): string {
  const map: Record<string, string> = {
    demo_seed_loaded: "Demo de QA carregado",
    calendar_seeded: "Calendário inicializado",
    opening_balance_loaded: "Saldo de abertura carregado",
    closing_run: "Fechamento executado",
    closing_dry_run: "Simulação de fechamento",
    closing_blocked: "Fechamento bloqueado",
    closing_already_closed: "Fechamento já confirmado",
    event_registered: "Evento FX Partner registrado",
    event_duplicate_rejected: "Evento duplicado rejeitado",
    price_set: "Preço cadastrado",
    price_created: "Preço cadastrado",
    price_overwritten: "Preço sobrescrito",
    trade_created: "Negócio registrado",
    trade_registered: "Negócio registrado",
    business_day_upsert: "Calendário atualizado",
    redemption_cancelled: "Resgate cancelado",
  };
  return map[a] ?? a;
}

export function translateEntityType(t: string): string {
  const map: Record<string, string> = {
    closing: "Fechamento",
    daily_closing: "Fechamento diário",
    nav_snapshot: "Snapshot de NAV",
    fx_partner_event: "Evento FX Partner",
    investment_request: "Aporte",
    redemption_request: "Resgate",
    asset_price: "Preço de ativo",
    price: "Preço de ativo",
    trade: "Negócio",
    business_day: "Dia útil",
    product: "Produto",
    opening_balance: "Saldo de abertura",
    system: "Sistema",
  };
  return map[t] ?? t;
}

export function translateCashAccountKind(k: string): string {
  switch (k) {
    case "bank": return "banco";
    case "broker": return "corretora";
    case "transitional_investments": return "investimentos em trânsito";
    case "residual": return "residual";
    default: return k;
  }
}

export function translateCashAccountName(n: string): string {
  // The seed creates accounts named in English; translate the well-known ones.
  switch (n) {
    case "Main Bank": return "Banco principal";
    case "Transitional Investments": return "Investimentos em trânsito";
    case "Residual Cash": return "Caixa residual";
    default: return n;
  }
}

export function translateTradeSide(s: string): string {
  switch (s) {
    case "buy": return "compra";
    case "sell": return "venda";
    default: return s;
  }
}

export function translateAllocationType(t: string): string {
  switch (t) {
    case "cash": return "Caixa pendente";
    case "asset": return "Ativo comprado com aporte pendente";
    default: return t;
  }
}

export function translateAllocationReason(r: string): string {
  switch (r) {
    case "cash_received_pending_cotization": return "Recebimento do aporte";
    case "deployed_pending_investment": return "Compra de ativo";
    case "cash_residual_after_trade": return "Caixa residual após compra";
    default: return r ?? "—";
  }
}

export function translatePriceSource(s: string): string {
  switch (s) {
    case "manual": return "manual";
    case "demo": return "demo";
    case "b3": return "B3";
    case "yahoo_finance": return "Yahoo Finance";
    default: return s;
  }
}
