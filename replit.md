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

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

## Product

Aplicação pública para explorar operações fictícias de um fundo: eventos de
aporte e resgate, cota diária, fechamentos, posições, pagamentos, planejamento
de liquidez e conciliação. O manual separado explica os fluxos. O parceiro FX é
simulado localmente e confirma operações em USDC fictício.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
