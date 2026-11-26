# 10 · Escanear boletos e comprovantes (Indra OCR)

Branch: `feat/escanear-ocr` (a partir de `feat/formas-pagamento`, commit `3710863`; PR para `claude/project-thread-dmcpk6`).
Telas (**aprovadas** pelo Jefferson em 25/11/2026): `docs/interfaces/09-telas-sem-prototipo.md`
Contrato da API: `docs/specs/07-ocr.md` (baseado em `indra-ocr-api.md`)

## Decisões fixadas (25/11/2026)

- **Segurança do token:** `OCR_API_TOKEN` nunca é impresso, logado, comitado nem colado em chat. Fica em `.env` (no `.gitignore`). Sem token configurado, o recurso fica oculto na UI e a ação retorna erro claro.
- **URL da API:** `https://ocr.rootflow.pro` (URL pública, porque o `indra-ocr` só escuta no loopback do servidor Oracle). Não alterar o compose nem outros containers do `indra-ocr`.
- **Escopo v1 de boletos:** inclui boletos bancários (47 dígitos, fator FEBRABAN com reinício em 22/02/2025) e **boletos de arrecadação/concessionária (48 dígitos)** com validação de DV (mód. 10 ou 11 conforme 3º dígito), extraindo o valor da linha e o vencimento do texto.
- **Vários boletos por documento (atualização v1):** lê todas as páginas até `OCR_MAX_PAGES` (padrão `20`) com timeout maior (`OCR_API_TIMEOUT_MS` padrão `180000`), separa cada linha digitável válida (sem repetir a mesma linha) associando valor/vencimento/beneficiário por página/região e devolve uma **lista de boletos** (`1 boleto` = lista de `1`, mantendo o formulário único aprovado).
- **Dono padrão:** quem escaneou a despesa/comprovante (podendo alterar na revisão respeitando papéis).
- **Persistência:** nenhuma tabela `scans` e nenhum armazenamento de imagem/PDF; o resultado permanece no estado do cliente até a confirmação. Salvamento de múltiplos boletos ocorre numa transação única (tudo ou nada), reutilizando as regras de `saveExpense`.
- **Concorrência e limites:** um documento por vez na chamada à API, semáforo global de 1 a 2 requisições simultâneas, `OCR_MAX_PAGES=20`, timeout padrão de 180s (`OCR_API_TIMEOUT_MS=180000`) e rate limit de 10/min por usuário.
- **Telas:** layout em `docs/interfaces/09-telas-sem-prototipo.md` **aprovado** pelo Jefferson ("sim faz tudo").

---

## Checklist de Implementação

### 1. Infraestrutura, ambiente e documentação
- [x] Branch `feat/escanear-ocr` criada a partir de `feat/formas-pagamento` (`3710863`)
- [x] `OCR_API_URL`, `OCR_API_TOKEN`, `OCR_API_TIMEOUT_MS=180000` e `OCR_MAX_PAGES=20` documentados em `.env.example` e `compose.yaml`
- [x] `.env` local configurado com token validado (`HTTP 200` em `POST /ocr?format=json`) e protegido pelo `.gitignore`
- [x] Passo de configuração de `OCR_API_URL`, `OCR_API_TOKEN`, `OCR_API_TIMEOUT_MS=180000` e `OCR_MAX_PAGES=20` no `.env` do servidor (copiado de `/DATA/Documents/projetos/indra-ocr/.env` antes do `up`) adicionado em `.claude/skills/deploy-contas-da-casa/SKILL.md` e `docs/deploy.md`
- [x] Contrato da API e stub E2E registrados em `docs/specs/07-ocr.md` (sem token; anotando divergências reais)

### 2. Cliente OCR (`src/lib/env.ts`, `src/lib/ocr/client.ts`)
- [x] Validação Zod das variáveis `OCR_API_URL` (padrão `https://ocr.rootflow.pro`), `OCR_API_TOKEN`
- [ ] Atualizar padrões Zod para `OCR_API_TIMEOUT_MS` (`180000`) e `OCR_MAX_PAGES` (`20`) em `src/lib/env.ts`, `src/lib/ocr/client.ts` e `docs/specs/07-ocr.md`
- [x] `scanDocument(file | Buffer, kind)` em módulo `import "server-only"`, enviando bytes crus (`POST /ocr?format=json&max_pages=...`, não multipart)
- [x] `AbortController` com timeout configurável, `CANCELED` em aborto externo e 1 retry apenas em erro de rede ou 5xx (nunca em 4xx)
- [x] Mensagens de erro em pt-BR (indisponível, timeout `"O leitor demorou demais. Tente de novo ou preencha à mão."`, arquivo inválido/grande demais, não reconhecido)
- [x] Logging enxuto apenas com duração, status e tamanho (nunca logar conteúdo, linha digitável completa nem token)
- [x] Testes Vitest com `fetch` mockado (sucesso, timeout, cancelamento, 4xx, 5xx, resposta malformada) e fixtures reais em `tests/fixtures/ocr/`

### 3. Extração e parsers (`src/lib/ocr/parse-boleto.ts`, `src/lib/ocr/parse-comprovante.ts`)
- [x] Saída tipada e validada em Zod (valores em centavos inteiros por string sem `float`; datas em ISO; sem LLM externo)
- [x] Boleto: `amountCents`, `dueDate`, `payee`, `payeeDocument`, `digitableLine` (47 bancário / 48 arrecadação), `barcode` (44), `confidence` por campo
- [x] Normalização tolerante da linha digitável (espaços, pontos, `O/0`, `l/1`, fronteira não-letra) e validação de DV (mód. 10 e mód. 11)
- [x] Linha digitável válida prevalece para valor e vencimento; fator FEBRABAN (desde 07/10/1997 com reinício em 22/02/2025); sinalização de divergência entre linha e texto
- [x] Arrecadação (48 dígitos): DV mód. 10/11 conforme 3º dígito, valor extraído da linha e vencimento extraído do texto
- [ ] Extração de **múltiplos boletos** por documento (`parseBoletos`), separando cada linha digitável válida sem duplicar a mesma linha e associando valor/vencimento/beneficiário por página/região (+ testes com PDF multi-boletos e stub)
- [x] Comprovante: `amountCents`, `paidOn`, `payee`, `payerName?`, `transactionId?`, `method?` (Pix/TED/boleto/cartão), `confidence`
- [x] Propagação da `conf` da linha de origem para aviso `"Confira"` e tratamento de página com `source = "error"` como falha parcial
- [x] Testes Vitest com casos reais anonimizados e bordas (valor zero/`"em aberto"`, sem vencimento, DV inválido, `O/0` e `1/l`, fator pós-22/02/2025)

### 4. Server actions, regras e segurança (`src/app/(app)/escanear/actions.ts`)
- [x] `requireMember()` em toda ação; `family_id` e papel exclusivamente da sessão; todas as consultas filtradas por `family_id`
- [x] Validação de arquivo por **magic bytes** e tamanho (limite configurável, 10 MB; JPEG/PNG/WebP/TIFF/PDF; nada gravado em disco)
- [x] Rate limit de 10/min por usuário e semáforo global (1 a 2 simultâneos)
- [x] Detecção de possível duplicata via `fingerprint` existente (avisa na revisão sem falhar)
- [x] Casamento de comprovante: despesas da família (`deleted_at is null`, pendente/atrasado, mês aberto, `amountCents` igual, vencimento ±45 dias), ordenação por similaridade beneficiário × descrição e proximidade de data; **nunca marca como paga sozinho**
- [x] Reuso de `saveExpense` e `markPaid` de `src/app/(app)/despesas/actions.ts`, estendendo `markPaid` com `paidOn` opcional validado (mês aberto, sem data futura) e validação de valor `> 0` (`"Informe um valor maior que zero."`)
- [ ] Suporte a lista de boletos em `scanDocumentAction` (cada item com sugestão/duplicata) e ação transacional tudo-ou-nada para lançar N boletos selecionados reutilizando regras de `saveExpense` e revalidando no servidor (+ testes Vitest)
- [x] Permissões: membro comum só marca próprias ou da Família; admin/dono marcam todas; mês fechado bloqueia ações
- [x] Testes Vitest (casamento, permissões, isolamento por `family_id`, mês fechado, rate limit, `fingerprint`, rollback e falhas de banco)

### 5. Interface e fluxo `/escanear` (`CC3 Front` + `CC5 Front-2`)
- [ ] Atualizar `docs/interfaces/09-telas-sem-prototipo.md` removendo `"PENDENTE DE APROVAÇÃO"` e documentando revisão de N boletos
- [ ] Sem token (`OCR_API_TOKEN`), pontos de entrada ocultos
- [ ] Pontos de entrada em `/despesas` e `/despesas/nova`; casca `/escanear` em `nav-utils.ts`, `Sidebar`, `MobileHeader` e `MobileBottomBar`
- [ ] Passo 1: `Boleto | Comprovante`, dropzone (desktop) / `"Tirar foto"` + `"Escolher arquivo"` (celular), conversão HEIC/redimensionamento no cliente (lado ≤ 2000px, JPEG 0.85), prévia com `"Trocar"`, dica fixa, fila/abort sem perder arquivo
- [ ] Passo 2 (1 Boleto): formulário idêntico ao de `/despesas/nova` pré-preenchido (`Descrição`, `Valor`, `Vencimento`, `Observação` com `"Linha digitável: …"`, dono padrão = quem escaneou, tipo sugerido por regras de `/importar`, avisos de confiança/divergência/duplicata)
- [ ] Passo 2 (Vários boletos — `CC3 Front`): cartão por boleto (valor, vencimento, beneficiário, avisos `"Confira"` e duplicata), checkbox por item (duplicatas desmarcadas por padrão), `"Editar"` abrindo formulário do item, `"Aplicar a todos"` (Tipo, Dono padrão = quem escaneou, Forma de pagamento, Status) e primário `"Lançar N despesas"`
- [ ] Passo 2 (Comprovante — `CC5 Front-2`): cartão `"Pagamento lido"` + lista `"Despesas parecidas"` com rádio, selo de correspondência, estado vazio e opções `"Marcar como paga"` / `"Criar despesa já paga"`
- [ ] Falha e sucesso (redirecionamento para `/despesas?mes=YYYY-MM` com banner `role="status"`: `"Despesa lançada a partir do boleto."` / `"N despesas lançadas a partir dos boletos."` / `"Despesa marcada como paga a partir do comprovante."` / `"Despesa lançada como paga a partir do comprovante."`)
- [ ] Responsividade `390px` e `1120px`, temas claro/escuro e acessibilidade (alvos ≥ 40px/44px, `focus-visible`, `aria-live`)

### 6. Verificação final, QA no navegador e entrega
- [ ] Revisão cruzada do código (`CC4 Infra-QA`) para CC1, CC2, CC3 e CC5 (incluindo stub)
- [ ] `pnpm test && pnpm lint && pnpm typecheck` passando após a última edição
- [ ] QA E2E no navegador (contra stub do CC1 e rodada curta contra API real): boleto único, PDF com vários boletos (com duplicata), conta de luz 48 dígitos, comprovante Pix com match, comprovante sem candidato, timeout, Cancelar, sem token, `390px` e `1120px`, claro e escuro
- [ ] `pnpm build` validado localmente
- [ ] PR aberto para `claude/project-thread-dmcpk6` descrevendo o que não foi testado em produção
