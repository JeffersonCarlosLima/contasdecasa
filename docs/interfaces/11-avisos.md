# 11 · Avisos de arquivos (sino) — `/avisos`

Sem protótipo. Pedido e aprovado pelo Jefferson em 2026-12-02 ("criar um ícone de notificação para avisar que
vai ser apagado, para a pessoa baixar e salvar em outro lugar, tanto as NFs quanto os comprovantes").

## Regras de apagar arquivos

- **Comprovante de pagamento** (despesas): o arquivo é apagado **60 dias depois de anexado**. O registro da despesa continua.
- **Nota fiscal de garantia**: o arquivo é apagado **quando a garantia termina** (`file_delete_on` = vencimento da garantia),
  mas nunca antes de **15 dias** a partir do dia em que a nota foi salva ou editada (garantia já vencida ao lançar ou ao
  entrar em vigor esta regra ganha 15 dias de aviso). O registro da garantia (produto, loja, datas, valor) continua; fica
  "Arquivo apagado" na lista e a edição permite enviar outro arquivo.
- Garantias ainda vigentes **não** têm o arquivo apagado.
- A limpeza roda dentro do app (`src/instrumentation.ts`): 1 minuto depois da partida e a cada 6 horas. Apagar é definitivo.
  Prazos: `RECEIPT_RETENTION_DAYS` (comprovantes, padrão 60).

## Sino

- Ícone de sino (44px de alvo) no menu lateral, à direita do logo, e no cabeçalho do celular, à esquerda do avatar.
- Selo com a quantidade de arquivos que serão apagados nos próximos **15 dias** (`9+` acima de 9); sem selo quando não há nada.
- `aria-label`: "Avisos: N arquivos serão apagados em breve" (ou "Avisos").
- Leva a `/avisos`. Título do cabeçalho do celular: "Avisos".

## `/avisos`

`heading` "Avisos" + apoio "Arquivos que serão apagados nos próximos 15 dias. Baixe e guarde em outro lugar."
Um cartão com a lista, ordenada pela data de apagar:
- Título (despesa ou produto), legenda "Comprovante de pagamento · {arquivo}" ou "Nota fiscal · {arquivo}",
  e em `--danger` "Será apagado hoje | amanhã | em N dias ({dd/mm/aaaa})".
- Ações: **Baixar** (secundário, força o download) e **Abrir** (ghost, vai para a despesa ou garantia). No celular, os dois em linha cheia.
Vazio: "Nenhum arquivo será apagado nos próximos 15 dias."
Rodapé (`caption`): "Comprovantes de pagamento são apagados 60 dias depois de anexados. Notas fiscais são apagadas quando a garantia termina. O registro da despesa ou da garantia continua; só o arquivo some."

## Dentro das telas
- Edição de despesa: o cartão do comprovante mostra "· será apagado em N dias".
- Edição de garantia: faixa "Este arquivo será apagado em {data}. Baixe a nota e guarde em outro lugar." quando faltam 15 dias ou menos;
  sem arquivo, "O arquivo desta nota foi apagado depois do fim da garantia. O registro continua aqui."
