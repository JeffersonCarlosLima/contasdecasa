# 10 · Garantias (notas fiscais)

Sem protótipo. Layout proposto e **aprovado por Jefferson em 2026-11-30** (pontos: layout, 12 meses como
prazo padrão, arquivos em volume local no servidor, no celular card no Dashboard + link em `/conta`).
Casca, tokens e classes `cc-` padrão. Menu lateral: item "Garantias" depois de "Fechamento do mês"; a barra
inferior do celular **não** muda (já tem 5 destinos).

## `/garantias` (lista)
`heading` "Garantias" + apoio "Notas fiscais dos produtos que ainda estão na garantia." Ação primária
"Adicionar nota" (`/garantias/nova`). Filtros em `SegmentedControl`: **Todas · Vigentes · Vencendo · Vencidas**
(Vigentes inclui as que vencem em breve) e busca por produto/loja. Desktop: tabela Produto (loja em legenda) ·
Dono · Compra · Vence em · Valor · Status · Nota (abrir arquivo). Celular: lista de cards (`cc-expense`).
Status com ícone + palavra: **Na garantia**, **Vence em breve** (≤ 90 dias), **Vencida** (data de vencimento antes de hoje, fuso `America/Araguaina`).
Vazio: "Nenhuma nota guardada ainda. Envie o PDF ou uma foto da nota fiscal e o Contas da Casa preenche os dados para você."
Vazio com filtro: "Nenhuma nota encontrada com esse filtro."

## `/garantias/nova` (enviar, ler e revisar)
Dois cartões (lado a lado no desktop; em coluna no celular):
1. **Nota fiscal:** dropzone (PDF, JPG, PNG, WebP até 10 MB; HEIC é convertido para JPEG no navegador; no celular também "Tirar foto"),
   estado "Lendo a nota…", aviso "Dados lidos da nota. Confira antes de salvar.", botão "Reler com OCR", pré-visualização.
2. **Dados da compra:** Produto · Loja · Data da compra · Valor · Garantia (meses; atalhos 3, 6, 12, 24, 36; padrão 12) ·
   Vence em (calculado = compra + meses; editável) · Número ou chave da NF · Dono (pessoas ou Família) · Observações.
   Campos lidos com baixa confiança mostram "Confira: leitura com baixa confiança." Se a nota tiver vários itens, chips "Produtos encontrados na nota" para escolher o produto.
   Ações: "Cancelar" e o único primário "Salvar nota".
Falha da OCR: "Não conseguimos ler a nota. Preencha à mão." (o arquivo continua anexado). Sem `OCR_API_TOKEN`: formulário manual e legenda "A leitura automática não está configurada. Preencha os dados à mão."
Nada é salvo sem a revisão e o clique em "Salvar nota".

## `/garantias/[id]` (detalhe/edição)
Mesmo formulário, com a nota guardada visível, "Substituir arquivo", "Baixar nota", "Reler com OCR" e "Excluir nota"
(`cc-btn--danger`, modal "Tem certeza que deseja excluir esta nota? O arquivo também será apagado e não dá para desfazer.").
Edita/exclui quem lançou a nota ou admin/dono; os demais só visualizam.

## Dashboard
Card "Garantias a vencer" ao final da página: até 3 garantias que vencem em 90 dias + "Ver todas"; some se não houver nenhuma.

## `/conta`
Card "Garantias" com o botão "Abrir garantias".

## Arquivo apagado (2026-12-02)
O arquivo da nota é apagado quando a garantia termina (com ao menos 15 dias de aviso pelo sino); o registro fica. Na lista, a coluna Nota
mostra "Arquivo apagado" no lugar de "Abrir". Regras completas em `11-avisos.md`.
