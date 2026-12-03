# Indra OCR — API (cópia da documentação)

Fonte: https://claude.ai/artifact/BSsnq6MpZnjF9SsP8nd6S9 (2026-11-25). Sem o token.

API HTTP que faz OCR de PDFs e imagens com o Indra OCR 1.2.0 no servidor Oracle: recebe o arquivo e devolve
markdown, texto puro ou JSON com posições.

## Acesso
- URL pública: https://ocr.rootflow.pro (túnel Cloudflare ServerOracle; pendente de ativação)
- URL interna, no Oracle: http://127.0.0.1:8766
- Autenticação: header `Authorization: Bearer <OCR_API_TOKEN>` (token em /DATA/Documents/projetos/indra-ocr/.env no Oracle; guardar em variável de ambiente `OCR_API_TOKEN`, nunca no código)
- Tamanho máximo: 50 MB por arquivo
- Concorrência: um documento por vez; os outros esperam na fila
- Formatos: PDF e imagens (PNG, JPG, TIFF, WebP…), detectados pelo conteúdo

## POST /ocr
Corpo = arquivo em bytes crus (não é multipart). Query: `format` = md | text | json (padrão md); `max_pages` inteiro ≥ 0 (0 = todas).
Respostas: 200 (md → text/markdown; text → text/plain; json → application/json); 400 arquivo ilegível/PDF com senha/parâmetro inválido/corpo vazio `{"error":"..."}`; 401 `{"error":"token inválido"}`; 413 acima de 50 MB.
Várias páginas: md e text juntam as páginas separadas por linha em branco.

Exemplo de resposta json:
```json
{"pages":[{"page":0,"source":"ocr","rotation":0,"note":"order=model","text":"Nota fiscal 12345","markdown":"Nota fiscal 12345","lines":[{"box":[21.7,39.9,415.8,77.3],"text":"Nota fiscal 12345","conf":0.994}],"blocks":[],"timings":{"total_ms":141.6}}]}
```
- `source`: ocr (leu a imagem), text (camada de texto do PDF) ou error (página falhou; motivo em `note`)
- `lines[].box`: [x0,y0,x1,y1] em pixels da página renderizada (PDFs a 200 dpi); `conf`: 0 a 1

## GET /health
Sem autenticação; retorna `{"ok":true}`.

## Exemplos
```bash
curl -H "Authorization: Bearer $OCR_API_TOKEN" --data-binary @nota.pdf "https://ocr.rootflow.pro/ocr?format=text"
```
```js
// Next.js route handler: repasse os bytes, não o FormData
const file = (await req.formData()).get("file");
const res = await fetch("https://ocr.rootflow.pro/ocr?format=md", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.OCR_API_TOKEN}` },
  body: Buffer.from(await file.arrayBuffer()),
});
```
Desempenho: imagem simples ~0,15 s (CPU, 4 threads); páginas escaneadas inteiras levam mais. Use timeout generoso em documentos longos ou limite com `max_pages`.

## Operação no Oracle
Tudo em /DATA/Documents/projetos/indra-ocr (config versionada em containers/indra-ocr/). `docker compose ps|logs -f api|up -d --build`. Trocar token: `openssl rand -hex 32` → OCR_API_TOKEN no .env → `docker compose up -d api`, e atualizar as aplicações. Licença: código Apache-2.0; pesos OpenRAIL-M modificada (livre para uso pessoal, pesquisa e startups < US$5M).
