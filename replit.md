# BREY Backoffice — demo pública

Demo operacional do backoffice BREY com dados sintéticos. Demonstra cotização,
fechamentos, aportes, resgates, liquidez e conciliação; não se conecta a parceiros
financeiros nem representa operações reais.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — API da demo
- `pnpm --filter @workspace/operator-ui run dev` — backoffice
- `pnpm --filter @workspace/manual-operador run dev` — manual
- `pnpm run typecheck` — validação TypeScript de todos os pacotes
- `pnpm --filter @workspace/api-server test` — testes da API
- `pnpm run seed:demo` — cria os dados fictícios no banco vazio
- `pnpm run demo:reset` — remove e recria os dados da demo
- A demo usa `DATABASE_URL`; não exige credenciais de parceiros externos.

## Acesso à demo

- Usuário: `demo-operador`
- Senha: `demo-brey-2026`
- Aviso exibido no login: “Demo com dados fictícios”.
- As credenciais são públicas e exclusivas desta demonstração. Não reutilize
  essa autenticação em um ambiente com dados reais.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/` — API Express, regras operacionais, mock do FX Partner (`src/services/mockFxPartner.ts`) e seed (`src/scripts/seed-demo.ts`)
- `artifacts/operator-ui/` — interface React/Vite do operador
- `artifacts/manual-operador/` — manual operacional em React/Vite
- `lib/calc/` — motor puro de cálculo de NAV, taxa, cota e lote de cotização
- `lib/db/src/schema/` — fonte de verdade do schema PostgreSQL (Drizzle)
- `lib/api-spec/openapi.yaml` — contrato OpenAPI usado para gerar `lib/api-zod` e `lib/api-client-react`
- `docs/regras-de-negocio.md` e `docs/contrato-fx-partner.md` — regras financeiras e contrato do parceiro FX

## Architecture decisions

- Cota oficial é sempre calculada sobre a posição fechada do dia útil em sequência cronológica; não há estimativa retroativa.
- Movimentações de cotas (`unit_ledger`) e de caixa (`cash_movements`) são append-only; posições dos cotistas derivam do ledger.
- O planejamento de liquidez (`liquidity_plans`) é operacional e não altera NAV, cota nem ledger de cotas.
- O parceiro de câmbio (FX Partner) é isolado atrás de webhook HMAC, polling por API key e mock local em USDC na demo.

## Product

Aplicação pública para explorar operações fictícias de um fundo: eventos de
aporte e resgate, cota diária, fechamentos, posições, pagamentos, planejamento
de liquidez e conciliação. O manual separado explica os fluxos. O parceiro FX é
simulado localmente e confirma operações em USDC fictício.

## Gotchas

- Os testes da API usam o banco dedicado `heliumdb_test` (configurado em `artifacts/api-server/vitest.config.ts`) para não sobrescrever os dados da demo.
- Após alterações em `lib/*`, rode `pnpm run typecheck` na raiz para atualizar as declarações TypeScript dos pacotes compostos.
