# BREY · back office for a cross-border investment product

> **Public demo with fictitious data.** BREY is an independent project of mine that ran as a closed beta with the partners' own money. This copy has made-up members, amounts and positions, and the FX partner is replaced by a local mock that follows the same contract.

**Live demo:** available on request, just send me a message on [LinkedIn](https://www.linkedin.com/in/fernandagaranhani). To run it locally, see "Run it" below; the demo login is shown on the login page.

![Dashboard](docs/screenshots/dashboard.png)

## The problem

A cross-border investment product needs a back office that works like a fund's: each member holds units, contributions and redemptions are priced at the unit value, and every payment has to be executed, confirmed by the FX partner and reconciled. The team also needs to know ahead of time how much cash each redemption will require.

## What I did

I defined the product and built the back office with Replit Agent: unit pricing, contributions, redemptions, payment obligations and liquidity planning. With the FX partner, which handled the currency exchange and USDC, I defined the API contract and the contribution and redemption flow, with pricing at D+1 and payment at D+2. In production, I validated the first real contribution and the first real redemption end to end, with the payment executed and reconciled.

## How it works

1. **Contribution:** the member sends BRL. The amount is priced at the next business day's unit value (D+1) and becomes units.
2. **FX and settlement:** the FX partner converts to USDC and confirms. In this demo, a local mock answers with the same contract (`docs/contrato-fx-partner.md`).
3. **Redemption:** priced at D+1, paid at D+2. The payment becomes an obligation in the liquidity plan, so the operator sees ahead of time how much cash is needed and when.
4. **Daily close:** positions, unit value and the ledger are closed and published. Each member's position and history comes from the ledger.

![Redemption flow](docs/screenshots/redemption.png)

### More screens

| Contributions & events | Members & positions |
| --- | --- |
| ![Contributions](docs/screenshots/contributions.png) | ![Members](docs/screenshots/members.png) |

## Rules I cared about

- The unit value comes from the closed position of the day, never from an estimate.
- Historical contributed value is kept separate from current position value and never treated as remaining principal (see `docs/regras-de-negocio.md`).
- Every unit and cash movement is recorded in append-only ledgers, and payments are reconciled against the partner's confirmation.

## Stack

pnpm monorepo · API: Express, PostgreSQL, Drizzle, Zod · Operator UI and operator manual: React, Vite, shadcn/ui · shared calculation library (`lib/calc`) · OpenAPI contract with generated clients · Built with Replit Agent and Claude.

## Run it

```sh
pnpm install
pnpm run seed:demo
```

See `replit.md` for the dev commands. `pnpm run demo:reset` recreates the demo data.

## Resumo em português

Back office de investimento cross-border, um projeto independente que rodou em beta fechado com capital dos próprios sócios. Defini o produto e construí com Replit Agent a cotização, os aportes e resgates, as obrigações de pagamento e o planejamento de liquidez. Com o parceiro de câmbio, defini o contrato de API e o fluxo, com cotização em D+1 e pagamento em D+2, e validei em produção o primeiro aporte e o primeiro resgate reais. Esta cópia é pública, com dados fictícios e o parceiro substituído por um mock. A demo ao vivo está disponível sob pedido pelo LinkedIn.

---

Fernanda Garanhani · Product Manager · [LinkedIn](https://www.linkedin.com/in/fernandagaranhani) · [Portfolio](https://fernanda-garanhani.replit.app)
