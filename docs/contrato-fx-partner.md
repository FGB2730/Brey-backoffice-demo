# Contrato de exemplo: Parceiro de câmbio (FX Partner)

Este contrato documenta o stub local da demo. Ele não representa um parceiro
real e não faz chamadas de rede para terceiros. Os valores de câmbio e as
confirmações são simulados.

## Convenções

| Propriedade | Valor |
|---|---|
| Base local | `/api/fx-partner` |
| Autenticação | Sessão do operador da demo |
| Ativo de confirmação | `USDC` fictício |
| Identificadores | Prefixo `demo-`; sem IDs de contas externas |
| Efeitos financeiros | Usam os serviços normais de evento, fechamento, pagamento e conciliação |

## Confirmar uma operação simulada

`POST /api/fx-partner/confirmations`

Pedido:

```json
{
  "operation": "investment",
  "externalEventId": "demo-investment-001",
  "participantId": "demo-cotista-01",
  "brlAmount": "12500.00",
  "units": null,
  "receivedAtUtc": "2026-10-05T12:00:00.000Z"
}
```

Para um resgate, `operation` é `redemption`, `units` contém as cotas solicitadas
e `brlAmount` é `null`. O servidor usa o calendário da demo para calcular as
datas D+0, D+1 e D+2. O valor devido do resgate é calculado pelo fechamento,
não pelo pedido de confirmação.

Resposta aceita:

```json
{
  "confirmationId": "demo-fx-000001",
  "status": "confirmed",
  "operation": "investment",
  "participantId": "demo-cotista-01",
  "brlAmount": "12500.00",
  "asset": "USDC",
  "assetAmount": "2500.000000",
  "simulated": true,
  "dates": {
    "requested": "2026-10-05",
    "cotization": "2026-10-06",
    "settlement": "2026-10-07"
  }
}
```

As datas acima são apenas um exemplo. O stub calcula as datas reais a partir do
calendário cadastrado. Para eventos de resgate, a confirmação não cria um valor
de pagamento final: isso só ocorre após a cotização D+1. O mock pode confirmar
o pagamento na data D+2, e a aplicação então percorre o fluxo de pagamento e
conciliação.

## Consultar uma confirmação

`GET /api/fx-partner/confirmations/{confirmationId}`

Resposta:

```json
{
  "confirmationId": "demo-fx-000001",
  "status": "confirmed",
  "asset": "USDC",
  "simulated": true
}
```

Uma confirmação desconhecida retorna HTTP `404`. Uma solicitação inválida
retorna HTTP `400` com um código de erro estável. O stub não aceita URL, chave,
conta ou identificador de parceiro fornecido pelo cliente.
