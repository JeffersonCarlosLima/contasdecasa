# 07 · Integração OCR (Indra OCR)

Especificação do contrato entre o **Contas da Casa** e a API externa **Indra OCR 1.2.0** para leitura de boletos e comprovantes.

## Configuração (variáveis de ambiente)

Validadas em `src/lib/env.ts` (`server-only`):

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `OCR_API_URL` | `https://ocr.rootflow.pro` | URL base da API Indra OCR |
| `OCR_API_TOKEN` | _(sem padrão)_ | Bearer token de autenticação. **Nunca** expor em código, logs ou cliente. Sem token, `isOcrEnabled()` retorna `false` e o recurso fica oculto. |
| `OCR_API_TIMEOUT_MS` | `180000` | Timeout da requisição ao servidor OCR em milissegundos (1000..600000). |
| `OCR_MAX_PAGES` | `20` | Quantidade máxima de páginas enviadas por documento (`max_pages`, 0..200; 0 = todas). |

## Contrato da API

- **Saúde (`GET /health`)**: sem autenticação, retorna `200` com `{"ok":true}`.
- **Leitura (`POST /ocr?format=json&max_pages=20`)**:
  - `max_pages` é lido de `OCR_MAX_PAGES` (padrão `20`).
  - Header obrigatório: `Authorization: Bearer <OCR_API_TOKEN>`
  - Corpo: **bytes crus do arquivo** (não `multipart/form-data`).
  - Formatos aceitos: PDF e imagens (PNG, JPG, TIFF, WebP). HEIC deve ser convertido para JPEG no navegador antes do envio. Limite da API: 50 MB (o app limita o upload a 10 MB).
  - Concorrência: 1 documento por vez na API; o app usa semáforo global no servidor e rate limit de 10 req/min por usuário.
- **Respostas**:
  - `200`: `application/json; charset=utf-8`
  - `400`: arquivo ilegível, PDF protegido por senha, parâmetro inválido ou corpo vazio (`{"error":"..."}`)
  - `401`: token inválido (`{"error":"token inválido"}`)
  - `413`: arquivo maior que 50 MB

## Verificação do contrato real (25/11/2026)

Chamada única validada contra `https://ocr.rootflow.pro` com PNG gerado de teste (`GET /health` e `POST /ocr?format=json&max_pages=3`):

1. **URL pública ativa**: a cópia local da doc (`indra-ocr-api.md`) mencionava o túnel Cloudflare como "pendente de ativação", mas `https://ocr.rootflow.pro` já está ativo e respondendo normalmente (`200`).
2. **Campo `blocks` preenchido**: o exemplo da doc mostrava `"blocks": []`, porém a resposta real retorna objetos estruturados em `blocks` (`{"label": "Section-Header" | "Text", "bbox": [x0,y0,x1,y1], "text": "..."}`).
3. **Campo `timings` detalhado**: além de `total_ms` mostrado no exemplo da doc, a resposta real inclui `orient_ms`, `det_ms`, `rec_ms`, `order_ms` e `table_ms`.
4. **Estrutura das páginas e linhas**: confirmada conforme a doc (`pages[].page`, `source` = `"ocr" | "text" | "error"`, `rotation`, `note`, `text`, `markdown`, `lines[].box` com 4 coordenadas e `lines[].conf` em `[0, 1]`).

## Política de cliente e extração

- **Cliente (`src/lib/ocr/client.ts`)**: roda apenas no servidor (`server-only`), aplica timeout via `AbortController`, faz **1 retry** apenas em erro de rede ou status `5xx` (nenhum retry em `4xx`), e registra apenas metadados enxutos (`status`, `bytes`, `durationMs`, `pages`) sem conteúdo nem segredos.
- **Extração determinística (sem LLM externo)**:
  - `src/lib/ocr/boleto-utils.ts`: normalização tolerante a `O/0` e `l/1`, validação DV Módulo 10 e Módulo 11 (bancário 47 dígitos e arrecadação 48 dígitos), fator de vencimento FEBRABAN com reinício em `22/02/2025` no fator `1000`.
  - `src/lib/ocr/parse-boleto.ts`: quando a linha digitável tem DV válido, valor e vencimento da linha prevalecem; divergências com o texto geram aviso para revisão.
  - `src/lib/ocr/parse-comprovante.ts`: extrai valor pago em centavos inteiros, data ISO, favorecido, pagador, identificador e método (`pix`, `ted`, `boleto`, `cartao`).
  - Páginas com `source: "error"` sinalizam falha parcial (`hasPartialFailure: true`); linhas com `conf < 0.8` emitem aviso `BAIXA_CONFIANCA`.

## Stub HTTP local para dev e testes em navegador (E2E)

Implementado em `tests/e2e/ocr-stub.ts` sem dependências externas (apenas `node:http` e `tsx` já presente nas `devDependencies`). Recusa iniciar quando `NODE_ENV=production` e escuta em `127.0.0.1`.

### Como subir em desenvolvimento ou E2E

```bash
# Terminal 1: subir o stub (porta padrão 8766, alterável por OCR_STUB_PORT)
OCR_API_TOKEN=token-local-teste pnpm tsx tests/e2e/ocr-stub.ts

# Terminal 2: subir o app apontando para o stub
OCR_API_URL=http://127.0.0.1:8766 OCR_API_TOKEN=token-local-teste pnpm dev
```

Em testes programáticos (Vitest ou Playwright), também é possível importar `startOcrStubServer`, `buildStubTestPdf` e `buildStubTestPng` diretamente de `tests/e2e/ocr-stub.ts` (usando `port: 0` para porta efêmera).

### Contrato simulado e marcadores

- **Endpoints**: `GET /health` → `200 {"ok":true}` e `POST /ocr?format=json|md|text&max_pages=N` com bytes crus, header `Authorization: Bearer <OCR_API_TOKEN>`, validação de magic bytes (`PDF`, `JPEG`, `PNG`, `WebP`, `TIFF`), erros `400`, `401` e `413` e fila FIFO de **1 documento por vez**.
- **Seleção de fixture** (marcador no texto/comentário do arquivo enviado):
  - `varios-boletos` ou `multi` → `tests/fixtures/ocr/varios-boletos.json` (2 páginas, 3 boletos únicos com 1 repetido e 1 arrecadação)
  - `boleto-bancario` (padrão quando há magic bytes válidos sem marcador específico) → `tests/fixtures/ocr/boleto-bancario.json`
  - `conta-luz-arrecadacao` (ou `arrecadacao` / `conta-luz`) → `tests/fixtures/ocr/conta-luz-arrecadacao.json`
  - `comprovante-pix` (ou `comprovante` / `pix`) → `tests/fixtures/ocr/comprovante-pix.json`
  - `pagina-erro` (ou `partial-error`) → 2 páginas, sendo a página 1 com `source: "error"`
- **Simulação de latência, fila e erros**:
  - `STUB:slow` (atraso padrão de `1500 ms`) ou `STUB:slow=<ms>` no arquivo, ou `OCR_STUB_DELAY_MS=<ms>` no ambiente do stub, para testar estado `"na fila"`, cancelamento e `TIMEOUT`.
  - `STUB_ERROR:400`, `STUB_ERROR:401`, `STUB_ERROR:413` ou `STUB_ERROR:500` para forçar respostas de erro específicas.
