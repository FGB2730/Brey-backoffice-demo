# Regras de negócio da demo BREY

Este documento descreve os conceitos financeiros apresentados pela demo. Os
dados do produto, das pessoas e das operações são inteiramente fictícios.

## Cotização

O fundo mantém uma cota oficial calculada em cada fechamento publicado. O valor
da cota representa a participação unitária no patrimônio líquido (NAV). O motor
calcula o NAV a partir do caixa, dos ativos marcados a mercado e dos passivos
aplicáveis; em seguida, calcula a cota e processa em lote os aportes e resgates
cuja data de cotização seja aquele dia útil.

O fechamento é cronológico e auditável. Um dia só pode ser publicado depois do
dia útil anterior. O resultado publicado inclui a cota, o NAV, as posições de
cotas e a reconciliação do cálculo.

## Valor aportado e principal

O aporte registra o valor financeiro recebido e, quando cotizado, a quantidade
de cotas emitidas. O valor atual da posição é calculado com as cotas do cotista
e a cota oficial vigente.

A demo não calcula principal remanescente, custo médio, principal devolvido em
resgates ou resultado realizado por cotista. Esses conceitos dependem de uma
política contábil definida para custo e para posições iniciais. Por isso, o
valor aportado histórico não deve ser apresentado como principal atual, nem
como valor atual da posição.

## Aportes

Um aporte recebido em D0 cria um evento e uma solicitação pendente. O dinheiro
fica identificado como aporte ainda não cotizado e não dilui as posições
existentes antes do fechamento aplicável. No próximo dia útil, D+1, o fechamento
usa a cota oficial para calcular e emitir as cotas correspondentes.

Na demo, a confirmação de câmbio do parceiro fictício representa a conversão
simulada para USDC. Ela não envia dinheiro nem chama um serviço externo.

## Resgates

Um resgate solicita uma quantidade de cotas, não um valor em reais definitivo.
Ao receber o pedido, o sistema verifica o saldo disponível e bloqueia as cotas
solicitadas. No fechamento de cotização D+1, o motor calcula o valor bruto:

`cotas resgatadas × cota oficial do fechamento`.

As cotas são então baixadas do saldo, e o valor devido vira uma obrigação de
pagamento. Antes da cotização, o valor financeiro final ainda não está definido.

## Liquidação e conciliação

O calendário de dias úteis determina D+0, D+1 e D+2. A liquidação do resgate é
prevista para D+2. A confirmação de pagamento recebida do mock do parceiro FX
avança a obrigação pelos estados operacionais; a baixa de caixa e a conciliação
continuam passando pelos serviços normais do backoffice.

A demo usa identificadores e comprovantes visivelmente fictícios. Nenhuma
confirmação representa pagamento real.

## Planejamento de liquidez

Para cada resgate pendente, o sistema estima o caixa necessário até a data de
liquidação. O plano mostra o valor estimado e final, o caixa operacional
disponível, aportes pendentes que podem ser usados como ponte e, se necessário,
uma sugestão de venda de ativo.

O plano é operacional: não altera NAV, cota ou ledger de unidades. A ponte
vincula caixa de um aporte pendente a uma obrigação de resgate sem emitir ou
queimar cotas. O fechamento, os movimentos de caixa e a conciliação permanecem
as fontes dos resultados efetivamente publicados.
