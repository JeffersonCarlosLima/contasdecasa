# 07 · Notas fiscais de garantia e OCR

Tabela `warranties` (migration 0007): produto, loja, data da compra, valor (centavos), meses de garantia, vencimento
(compra + meses, gravado), número/chave da NF, observações, dono (nulo = Família), quem lançou, dados do arquivo.
Toda consulta filtra por `family_id`. Editar/excluir: quem lançou ou admin/dono.

## Arquivos
PDF/JPG/PNG/WebP até 10 MB, tipo conferido pelo conteúdo (não pelo nome). Gravados em `WARRANTY_FILES_DIR`
(`/data/garantias` no Docker, volume `garantias` do compose) em `{family_id}/{uuid}.{ext}`; entregues só por
`/garantias/[id]/arquivo` com sessão e checagem de família. **Entra no backup do deploy** (o `pg_dump` não cobre os arquivos).

## OCR (Indra OCR 1.2.0, ver `indra-ocr-api.md` nos arquivos do projeto)
`POST {OCR_API_URL}/ocr?format=json&max_pages=3`, corpo = bytes crus, `Authorization: Bearer $OCR_API_TOKEN`.
Chamada só no servidor (`src/lib/ocr/client.ts`); fila de 1 documento por vez no processo; timeout `OCR_API_TIMEOUT_MS` (60 s);
1 retry apenas em falha de rede/5xx. Não registra o conteúdo do documento. A API devolve texto e linhas com confiança,
não campos: a extração (`src/lib/warranty/extract.ts`) é nossa e só **sugere** (chave de acesso de 44 dígitos ou número da NF,
emitente, data de emissão, valor total, itens). Linhas com confiança < 0,85 viram "Confira". Sem `OCR_API_TOKEN`, o recurso fica desligado.
Limite: 20 leituras por usuário a cada 10 minutos (em memória).
