# 09 · Telas sem protótipo

Não existe layout aprovado para estas telas. **Não implemente sem confirmar o layout com o Jefferson.**
Proposta (para aprovação), usando só componentes e tokens existentes:

## `/convite/[token]`
Mesma coluna de formulário de `01-entrar.md` (sem painel telha no celular). Título "Você foi convidado
para a {Família}", apoio "{Fulano} convidou {email}.". Se não logado: botões **Criar conta** (email fixo
do convite) e **Já tenho conta**. Logado com o email do convite: botão primário **"Entrar na família"**.
Token inválido/expirado: "Este convite expirou ou já foi usado. Peça um novo link para quem convidou você."

## `/conta`
Casca do app, `heading` "Minha conta", cards: **Dados** (nome, email), **Senha** (trocar senha),
**Aparência** (tema Claro/Escuro/Sistema), **Sair** (botão `cc-btn--secondary`). Dono: card
"Zona de perigo" com **Transferir posse** e **Excluir família** (`cc-btn--danger`, confirmação).

## Importação de extratos — `/importar`, `/importar/[id]`, `/importar/[id]/confirmar`, `/importar/historico`

Fluxo para importação de extratos bancários e faturas de cartão (arquivos OFX e CSV):

### `/importar` (Upload e Mapeamento)
- Dropzone de arquivo (suporte a `.ofx` e `.csv`) e seleção de forma de pagamento ativa.
- Família sem formas: admin/dono vê *"Cadastre uma conta ou cartão em [Formas de pagamento](/tipos#formas) antes de importar."*; membro comum vê *"Peça a um admin da família para cadastrar uma conta ou cartão antes de importar."*. Botão de envio desabilitado.
- Link "Gerenciar formas de pagamento" visível apenas para admin/dono.
- Para arquivos CSV: passo intermediário de mapeamento de colunas (data, descrição, valor) com prévia das primeiras linhas.

- Campo obrigatório **Mês de referência (MM/AAAA)**, mês atual por padrão; todo o lote é gravado nessa competência. Botão fica travado durante o processamento. *(Adição pendente de aprovação do Jefferson.)*

### `/importar/[id]` (Revisão do Lote)
- Lista e classificação dos lançamentos importados com sugestões automáticas por regras ou histórico (tipo, categoria, responsável, ignorar).
- **Descrição editável** em cada linha (campo `.cc-input` na coluna Descrição, no card do celular também): salva ao sair do campo ou com Enter, Esc desfaz; vazio volta para o texto do extrato. Quando editada, mostra abaixo em legenda "No extrato: {texto original}". A despesa é gravada com a descrição editada. *(Pedido do Jefferson em 2026-11-11.)*
- **"Lembrar regra"** (modal) ganha o campo opcional **"Nome a usar na despesa"**, pré-preenchido com a descrição editada. Nas próximas importações, lançamentos que casarem com a regra já chegam com esse nome (além da categoria/dono). O mesmo campo aparece na seção de regras em `/tipos`, e a lista mostra "padrão → nome".
- Desktop: tabela de revisão (`ReviewTable`) com ações em lote (`BulkActionsBar`) e botão primário **"Continuar para confirmação ({n})"** nas ações do topo (`.cc-top .cc-actions`).
- **Celular:** cards de revisão (`ReviewMobileCards`). **O botão "Continuar para confirmação" fica numa barra fixa no rodapé (sai do topo no celular)**, com contador de lançamentos selecionados e motivo visível quando desabilitado (ex.: "Selecione ao menos um lançamento", "X despesas selecionadas sem categoria", "X receitas selecionadas sem responsável").

### `/importar/[id]/confirmar` (Confirmação)
- Resumo agrupado das despesas por mês de competência/fatura, receitas destinadas à renda em `/mes`, e lançamentos ignorados.
- Botão primário **"Confirmar importação"**.
- **Redirecionamento pós-confirmação:** abre `/despesas?mes=YYYY-MM&lote=<id>` no mês com o maior número de despesas criadas pelo lote, exibindo o aviso com o resumo da importação (quantidade de despesas no mês, menção a outros meses afetados com link direto e receitas enviadas para a renda em `/mes`).

### `/importar/historico` (Histórico de Lotes)
- Lista de lotes confirmados com data de importação, nome do arquivo, forma de pagamento vinculada, quantidade de lançamentos e ação de **Desfazer importação** (com modal de confirmação).

## Escanear boleto ou comprovante (`/escanear`) — aprovado pelo Jefferson em 25/11/2026

Fluxo assistido por OCR para ler um documento por vez (foto da câmera, imagem ou PDF, sem guardar o arquivo no servidor) e preencher uma ou várias despesas (boletos) ou dar baixa em uma pendente (comprovante). Nada é gravado sem revisão e confirmação do usuário.

**Disponibilidade por configuração:** se `OCR_API_TOKEN` não estiver definido no servidor, o recurso fica oculto (nenhum ponto de entrada aparece).

### Pontos de entrada

1. **Em `/despesas` (`04-despesas.md` / `Despesas.dc.html`):**
   - **Desktop (`> 760px`):** botão secundário (`cc-btn cc-btn--secondary cc-hide-sm`) **"Escanear boleto ou comprovante"** em `.cc-top .cc-actions`, ao lado de **"Importar extrato"** e do primário **"Lançar despesa"**.
   - **Celular (`≤ 760px`):** (revisado em 2026-12-03, ver `04-despesas.md` → "Celular: topo e filtros compactos") o mesmo botão secundário fica no topo, ao lado de **"Importar extrato"**, em duas colunas iguais, com rótulo visível curto **"Escanear"** e `aria-label="Escanear boleto ou comprovante"`, altura mínima de 44px.
   - **Barra inferior (`cc-bottom`):** não muda (mantém Início · Despesas · botão central `cc-fab` **"Lançar despesa"** · Mês · Família).
2. **Em `/despesas/nova` (`05-lancar-despesa.md` / `NovaDespesa.dc.html`):**
   - Link **"Preencher a partir de foto ou PDF"** (`label cc-touch-link`, cor `var(--brand-ink)`) logo abaixo do título **"Lançar despesa"** no desktop (e no topo do formulário no celular), apontando para `/escanear` (preservando `?mes=YYYY-MM` quando presente).

### Casca e estrutura da rota `/escanear`

- **Desktop (`> 760px`):** casca padrão com menu lateral `.cc-side` (item **"Despesas"** ativo com `aria-current="page"`; o botão primário **"Lançar despesa"** da lateral fica oculto como em `/despesas/nova` para manter um único `cc-btn--primary` na tela). Conteúdo em `.cc-main > .cc-wrap` com `max-width: 880px` (igual a `NovaDespesa.dc.html`). Topo `.cc-top cc-hide-sm` com link **"← Despesas"** (`label`, cor `var(--brand-ink)`) e `h1.heading` **"Escanear documento"**.
- **Celular (`≤ 760px`):** cabeçalho `.cc-mtop` com botão **"Voltar"** (`cc-month__btn` → `/despesas`, alvo ≥ 40px) e título **"Escanear documento"** (classe `title`). **Sem barra inferior** (`.cc-bottom` oculta, igual a `/despesas/nova`).
- **Nota de implementação (pós-aprovação):** estender `src/components/app/nav-utils.ts` (`isExpenseFormRoute`, `getMobileHeaderTitle` e estado ativo de `/despesas` na `Sidebar`) para reconhecer `/escanear` com o mesmo comportamento de `/despesas/nova`.

### Componentes `cc-` e tokens reutilizados

- **Componentes e classes existentes:** `Button` (`.cc-btn`, `.cc-btn--primary`, `.cc-btn--secondary`, `.cc-btn--ghost`, `.cc-btn--sm`), `SegmentedControl` (`.cc-seg`), `Field` (`.cc-field`, `.cc-field--full`, `.cc-field__label`, `.cc-field__hint`, `.cc-field__hint--error`, `.cc-input`, `.cc-input--error`, `.cc-input__text`), `MoneyInput` (`.cc-input__prefix` + `inputmode="decimal"`), `CategoryChip` (`.cc-chip`, `.cc-chip__dot`), `MemberAvatar` (`.cc-avatar`, `.cc-avatar--a..d`, `.cc-avatar--family`, `.cc-avatar--lg`), `ExpenseRow` (`.cc-list`, `.cc-expense` — no Passo 2 Comprovante com override local `grid-template-columns: auto 36px 1fr auto` para acomodar o rádio antes de `.cc-expense__icon` —, `.cc-expense__main`, `.cc-expense__title`, `.cc-expense__meta`, `.cc-expense__side`, `.cc-expense__value`), `StatusBadge` (`.cc-badge`, `.cc-badge--paid`, `.cc-badge--pending`, `.cc-badge--late`), `.cc-role`, `.cc-card`, `.cc-card__head`, `.cc-form`, `.cc-filters`, `.cc-select`, `.cc-check`, `.cc-formfoot`, `.cc-actions--wide`, `.cc-num`, `.cc-muted`, `.cc-touch-link`, `.cc-hide-sm`, `.cc-only-sm`, além das classes tipográficas `.heading`, `.title`, `.body`, `.label`, `.caption`.
- **Tokens CSS (`src/styles/tokens.css`):** `--surface`, `--surface-raised`, `--surface-sunken`, `--line`, `--line-strong`, `--ink`, `--ink-muted`, `--brand`, `--on-brand`, `--brand-soft`, `--brand-ink`, `--invest`, `--invest-soft`, `--paid`, `--paid-soft`, `--pending`, `--pending-soft`, `--danger`, `--danger-soft`, `--focus`, `--person-a`..`--person-d`, `--family`, `--chart-1`..`--chart-6`, `--shadow-card`, `--space-1`..`--space-8`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-full`, `--font-display`, `--font-sans`.

### Passo 1 — Enviar documento

Card principal (`.cc-card`, `gap: var(--space-5)`):

1. **Tipo de documento:** controle segmentado (`SegmentedControl` / `.cc-seg`, `aria-label="Tipo de documento"`): **Boleto** | **Comprovante** (padrão: **Boleto**).
2. **Seleção de arquivo (um por vez, sem lote):**
   - **Desktop (`> 760px`):** dropzone interativa usando `.cc-card` com borda `1px dashed var(--line)` (em arrasto: `2px dashed var(--brand-ink)` e fundo `var(--surface-sunken)`), `role="button"`, `tabIndex={0}`. Aceita PDF, JPG, PNG, WebP, TIFF e HEIC (imagens são redimensionadas no navegador para lado ≤ 2000px em JPEG 0.85, inclusive convertendo HEIC via canvas; limite no servidor: 10 MB).
   - **Celular (`≤ 760px`):** dois botões `.cc-btn .cc-btn--secondary` com altura ≥ 44px: **"Tirar foto"** (`accept="image/*" capture="environment"`) e **"Escolher arquivo"** (`accept="application/pdf,image/*"`).
   - **Prévia com arquivo escolhido:** substitui a área de seleção por bloco em `var(--surface-sunken)` com miniatura da imagem (ou ícone de PDF), nome do arquivo (`.label`), tamanho (`.caption .cc-muted`) e botão **"Trocar"** (`.cc-btn .cc-btn--secondary .cc-btn--sm`, mínimo 40px no celular).
   - **Dica fixa (`.cc-field__hint`):** *"Enquadre o boleto inteiro, com boa luz e sem reflexo."*
3. **Estado de envio / fila:**
   - Região `role="status"` com `aria-live="polite"` (fundo `var(--surface-sunken)`, borda `1px solid var(--line)`, `border-radius: var(--radius-md)`): spinner Lucide (`aria-hidden="true"`) + **"Lendo documento…"** (quando em espera na fila da API, exibe apoio *"Na fila do leitor. Isso pode levar alguns segundos."*).
   - Durante o envio, o botão **"Cancelar"** aborta a requisição (`AbortController`) e devolve o usuário ao Passo 1 **sem perder o arquivo selecionado**.
4. **Rodapé (`.cc-formfoot .cc-actions--wide`):**
   - **Cancelar** (`.cc-btn--secondary`: volta para `/despesas` quando ocioso; aborta a leitura durante o envio).
   - **Ler documento** (`.cc-btn--primary`, único primário da tela; desabilitado sem arquivo selecionado e durante o envio).

#### Mockup ASCII — Passo 1

**Desktop (1120px):**
```text
+------------------+------------------------------------------------------------------+
| Contas da Casa   | <- Despesas                                                      |
|                  | Escanear documento                                               |
| [ ] Dashboard    |                                                                  |
| [>] Despesas     | +--------------------------------------------------------------+ |
| [ ] Importar     | | [ Boleto | Comprovante ]                                     | |
| [ ] Fechamento   | |                                                              | |
| [ ] Tipos        | | + - - - - - - - - - - - - - - - - - - - - - - - - - - - - -+ | |
| [ ] Família      | | :                      (icone upload)                      : | |
|                  | | :  Arraste o boleto ou comprovante aqui ou clique para     : | |
|                  | | :  selecionar (PDF, JPG, PNG, WebP, TIFF ou HEIC, até 10MB): | |
|                  | | + - - - - - - - - - - - - - - - - - - - - - - - - - - - - -+ | |
|                  | | Enquadre o boleto inteiro, com boa luz e sem reflexo.        | |
|                  | |                                                              | |
|                  | | (Com arquivo: [thumb] boleto-luz.jpg · 412 KB  [ Trocar ])   | |
|                  | | (Enviando:    (o) Lendo documento...                        ) | |
|                  | | ------------------------------------------------------------ | |
| [J] Jefferson    | |                           [ Cancelar ]  [ Ler documento ]    | |
|     Família · 3  | +--------------------------------------------------------------+ |
+------------------+------------------------------------------------------------------+
```

**Celular (390px):**
```text
+---------------------------------------+
| [<]       Escanear documento          |
+---------------------------------------+
| +-----------------------------------+ |
| | [ Boleto | Comprovante ]          | |
| |                                   | |
| | [  Tirar foto  ] (44px)           | |
| | [  Escolher arquivo  ] (44px)     | |
| |                                   | |
| | (Com arquivo:)                    | |
| | +-------------------------------+ | |
| | | [thumb] boleto-luz.jpg 412 KB | | |
| | | [ Trocar ]                    | | |
| | +-------------------------------+ | |
| | Enquadre o boleto inteiro, com    | |
| | boa luz e sem reflexo.            | |
| |                                   | |
| | (Enviando: (o) Lendo documento...) | |
| | --------------------------------- | |
| | [ Cancelar ]  [ Ler documento ]   | |
| +-----------------------------------+ |
+---------------------------------------+
(Sem barra inferior cc-bottom)
```

### Passo 2 — Boleto (revisão e criação de despesa)

Exibe o formulário **idêntico** ao de `05-lancar-despesa.md` (`NovaDespesa.dc.html`), dentro de `.cc-card` (`gap: 20px`), pré-preenchido com os dados extraídos:

- **Topo do cartão (`.cc-card__head`):** título `h2.title` **"Conferir boleto"** e botão `.cc-btn .cc-btn--secondary .cc-btn--sm` **"Trocar documento"** (volta ao Passo 1 mantendo a possibilidade de enviar outro arquivo).
- **Avisos abaixo do cabeçalho (quando aplicável, cor nunca sozinha — sempre ícone + texto):**
  - **Baixa confiança (`conf < 0.80`) ou campo não encontrado:** faixa em `var(--pending-soft)` com texto `var(--pending)` — *"Confira os campos marcados antes de lançar."*; campos afetados mostram dica `.cc-field__hint` *"Confira este dado no boleto."*
  - **Divergência entre linha digitável e texto:** faixa em `var(--pending-soft)` com texto `var(--pending)` — *"O valor ou vencimento da linha digitável difere do texto lido. Usamos os dados da linha; confira antes de salvar."*
  - **Possível duplicata (via `fingerprint`):** faixa em `var(--pending-soft)` com texto `var(--pending)` — *"Já existe uma despesa parecida neste mês. Confira antes de lançar para não duplicar."* (avisa sem bloquear).
  - **Falha parcial em PDF (`source = "error"`):** *"Algumas páginas do documento não puderam ser lidas. Confira os campos preenchidos."*
- **Ordem e pré-preenchimento dos campos:**
  1. Grade `.cc-form`:
     - **Descrição** (`.cc-field--full`): beneficiário/cedente lido.
     - **Valor** (`MoneyInput`, `inputmode="decimal"`): centavos inteiros da linha digitável válida (47 ou 48 dígitos) ou do texto; hint **"Valor de cada parcela."**. Se valor for zero ou "em aberto", abre vazio com erro *"Informe um valor maior que zero."* ao tentar enviar.
     - **Vencimento** (`type="date"`): data calculada do fator FEBRABAN (linha bancária 47 dígitos, considerando reinício em 22/02/2025) ou extraída do texto (arrecadação 48 dígitos ou fallback).
  2. Fieldset **Tipo de despesa**: chips `.cc-chip` + link **"+ Novo tipo"** (→ `/tipos`). Tipo pré-selecionado pelas regras de `/importar` (`import_rules` / histórico por beneficiário).
  3. Grade `.cc-form`:
     - **De quem é a despesa** (`.cc-field--full`, chips com `MemberAvatar`): **dono padrão é quem escaneou** (`"{Nome} (você)"`), podendo ser alterado para outro membro (apenas por admin/dono; para membro comum, chips de outros membros ficam desabilitados como em `ExpenseForm.tsx`) ou **"Família (dividir)"**. Hint inicial (com dono individual): **`"Despesa individual de {Nome}. Lançado por {usuário}."`**; ao selecionar **"Família (dividir)"**, muda para **`'"Família" divide a despesa entre {participantes}, {regra}. Lançado por {usuário}.'`**
     - **Forma de pagamento** (`.cc-select`, 44px): `<option value="">Boleto / Pix</option>` como opção padrão inicial (como em `ExpenseForm.tsx`), seguida das formas ativas cadastradas da família (mantendo a regra de sugestão de fatura caso o usuário escolha um cartão).
     - **Status** (`SegmentedControl` **Pendente | Pago**): padrão **Pendente**.
     - **Quem pagou (quando pago)** (`.cc-select`, 44px): desabilitado enquanto Pendente.
  4. Bloco em `var(--surface-sunken)` (`padding: 16px`, `gap: 12px`):
     - Checkbox **"Compra parcelada"** (`.cc-check`) → **Parcela atual** e **Total de parcelas**.
     - Checkbox **"Repetir todo mês (despesa recorrente)"** (`.cc-check`).
  5. **Observação (opcional)** (`.cc-field--full`): pré-preenchido com **"Linha digitável: {linha}"** quando extraída.
  6. Rodapé (`.cc-formfoot .cc-actions--wide`, ordem DOM: secundário primeiro, primário por último): **Cancelar** (`.cc-btn--secondary`, volta para `/despesas`, igual a `NovaDespesa.dc.html`) · **Lançar despesa** (`.cc-btn--primary`).

#### Mockup ASCII — Passo 2 (Boleto)

**Desktop (1120px):**
```text
+------------------+------------------------------------------------------------------+
| Contas da Casa   | <- Despesas                                                      |
|                  | Escanear documento                                               |
| [ ] Dashboard    |                                                                  |
| [>] Despesas     | +--------------------------------------------------------------+ |
| [ ] Importar     | | Conferir boleto                           [ Trocar documento ] | |
| [ ] Fechamento   | | [!] Confira os campos marcados antes de lançar.              | |
| [ ] Tipos        | |                                                              | |
| [ ] Família      | | Descrição                                                    | |
|                  | | [ Companhia de Energia Elétrica                            ] | |
|                  | |                                                              | |
|                  | | Valor                          Vencimento                    | |
|                  | | [ R$ | 248,90              ] [ 18/11/2026                ] | |
|                  | | Valor de cada parcela.         Confira este dado no boleto.  | |
|                  | |                                                              | |
|                  | | Tipo de despesa                                              | |
|                  | | (• Moradia) (• Alimentação) [• Contas da casa] (+ Novo tipo) | |
|                  | |                                                              | |
|                  | | De quem é a despesa                                          | |
|                  | | [J Jefferson (você)] (L Lorrane) (F Filho(a)) (Família)      | |
|                  | | Despesa individual de Jefferson. Lançado por Jefferson.      | |
|                  | |                                                              | |
|                  | | Forma de pagamento             Status        Quem pagou      | |
|                  | | [ Boleto / Pix             v] [Pendente|Pago] [Disponível q..] | |
|                  | |                                                              | |
|                  | | +----------------------------------------------------------+ | |
|                  | | | [ ] Compra parcelada                                     | | |
|                  | | | [ ] Repetir todo mês (despesa recorrente)                | | |
|                  | | +----------------------------------------------------------+ | |
|                  | |                                                              | |
|                  | | Observação (opcional)                                        | |
|                  | | [ Linha digitável: 83670000002-0 48900048100-9 ...         ] | |
|                  | | ------------------------------------------------------------ | |
| [J] Jefferson    | |                           [ Cancelar ]  [ Lançar despesa ]   | |
|     Família · 3  | +--------------------------------------------------------------+ |
+------------------+------------------------------------------------------------------+
```

**Celular (390px):**
```text
+---------------------------------------+
| [<]       Escanear documento          |
+---------------------------------------+
| +-----------------------------------+ |
| | Conferir boleto        [ Trocar ] | |
| | [!] Confira os campos marcados    | |
| |     antes de lançar.              | |
| |                                   | |
| | Descrição                         | |
| | [ Companhia de Energia Elétrica ] | |
| |                                   | |
| | Valor                             | |
| | [ R$ | 248,90                   ] | |
| | Valor de cada parcela.            | |
| |                                   | |
| | Vencimento                        | |
| | [ 18/11/2026                    ] | |
| | Confira este dado no boleto.      | |
| |                                   | |
| | Tipo de despesa                   | |
| | (• Moradia) [• Contas da casa]    | |
| | (+ Novo tipo)                     | |
| |                                   | |
| | De quem é a despesa               | |
| | [J Jefferson (você)] (L Lorrane)  | |
| | (F Filho(a)) (Família (dividir))  | |
| | Despesa individual de Jefferson.  | |
| | Lançado por Jefferson.            | |
| |                                   | |
| | Forma de pagamento                | |
| | [ Boleto / Pix                v ] | |
| | Status                            | |
| | [ Pendente | Pago ]               | |
| | Quem pagou (quando pago)          | |
| | [ Disponível quando pago      v ] | |
| |                                   | |
| | +-------------------------------+ | |
| | | [ ] Compra parcelada          | | |
| | | [ ] Repetir todo mês          | | |
| | +-------------------------------+ | |
| |                                   | |
| | Observação (opcional)             | |
| | [ Linha digitável: 83670000002...]| |
| | --------------------------------- | |
| | [ Cancelar ]                      | |
| | [        Lançar despesa         ] | |
| +-----------------------------------+ |
+---------------------------------------+
(Sem barra inferior cc-bottom)
```

### Passo 2 — Vários boletos (`N > 1` boletos no mesmo documento)

Quando o documento (ex.: PDF multipágina ou foto com mais de um código) retorna 2 ou mais boletos distintos (até `OCR_MAX_PAGES`, padrão 20), exibe uma tela de revisão em lote baseada visualmente em `/importar/[id]` (`BatchReviewView`, `BulkActionsBar`, `ReviewMobileCards` e `.cc-review-bar`), dentro de `.cc-wrap` (880px):

1. **Topo do fluxo e resumo:**
   - Cabeçalho `.cc-card__head`: título `h2.title` **"{N} boletos encontrados"** com apoio `.caption .cc-muted` (`"{X} selecionados · R$ {total}"`, valor em `.cc-num`) e botão `.cc-btn .cc-btn--secondary .cc-btn--sm` **"Trocar documento"** (volta ao Passo 1).
   - Se houver falha parcial em páginas (`hasPartialFailure`): faixa em `var(--pending-soft)` / `var(--pending)` — *"Algumas páginas do documento não puderam ser lidas. Confira os boletos extraídos."*
2. **Faixa "Aplicar a todos" (baseada em `BulkActionsBar`, `background: var(--brand-soft)`, `border: 1px solid var(--brand)`, `border-radius: var(--radius-md)`, `padding: var(--space-3) var(--space-4)`):**
   - Checkbox **"Selecionar todos"** (`.cc-check`, alvo ≥ 40px) + contagem `"{selecionados} de {total} selecionados"`.
   - Controles em lote (`.cc-select`, altura `40px`, com `aria-label` claro):
     - **Tipo:** seleciona uma categoria da família para aplicar a todos os itens marcados.
     - **Dono:** seleciona membro ou **"Família (dividir)"** (padrão inicial por item: **quem escaneou**; membro comum vê apenas a si mesmo e **"Família (dividir)"**).
     - **Forma de pagamento:** `"Boleto / Pix"` ou formas ativas da família.
     - **Status:** **Pendente** | **Pago** (quando muda para Pago em lote, define `Quem pagou` = usuário logado).
3. **Cartões de boleto (1 `.cc-card` por boleto):**
   - **Seleção inicial:** todos os boletos começam marcados (`selected = true`), **exceto** os que tiverem `duplicateWarning` (duplicata detectada via `fingerprint`), que começam desmarcados (`selected = false`).
   - **Cartão resumido (estado padrão):**
     - Topo: checkbox `.cc-check` (alvo ≥ 40px) · página de origem (`.caption .cc-muted`, ex.: `"Página 2"`), descrição/beneficiário em negrito, **Valor** (`.cc-num`), **Vencimento** (`dd/mm/aaaa` ou `"Sem vencimento"`), metadados (`"{Tipo} · {Dono} · {Status}"`).
     - Avisos (sempre ícone + palavra/texto, nunca cor sozinha):
       - `.cc-badge .cc-badge--pending` **"Confira"** quando houver baixa confiança (`conf < 0.80`), divergência linha×texto, valor zero ou vencimento ausente.
       - Aviso de duplicata em `var(--pending-soft)` / `var(--pending)`: *"Já existe uma despesa parecida neste mês."* (item começa desmarcado).
     - Botão `.cc-btn .cc-btn--secondary .cc-btn--sm` **"Editar"** (`aria-expanded`, mínimo 40px no celular) para abrir/recolher os campos completos daquele item.
   - **Cartão expandido ("Editar"):**
     - Exibe inline os campos daquele boleto no mesmo padrão de `NovaDespesa.dc.html` (Descrição, Valor `MoneyInput`, Vencimento `type="date"`, Tipo `.cc-chip`, De quem é a despesa com `MemberAvatar`, Forma de pagamento `.cc-select`, Status `.cc-seg`, Quem pagou `.cc-select` quando pago, Observação `"Linha digitável: …"`), e botão **"Fechar edição"** (`.cc-btn .cc-btn--ghost .cc-btn--sm`).
   - **Destaque de erro:** item selecionado com campo inválido (valor ≤ 0, sem descrição, sem vencimento, sem categoria ou mês fechado) recebe borda `1px solid var(--danger)` e `box-shadow: inset 3px 0 0 var(--danger)` (igual `ReviewMobileCards.tsx`) + mensagem `role="alert"`.
4. **Ações e barra fixa no celular:**
   - **Desktop (`> 760px`):** `.cc-formfoot` com **Cancelar** (`.cc-btn--secondary`, → `/despesas`) e primário **"Lançar {X} despesas"** (ou **"Lançar despesa"** quando `X = 1`; desabilitado se `X = 0` ou houver erro de validação nos selecionados, exibindo motivo acessível).
   - **Celular (`≤ 760px`):** barra fixa no rodapé (`.cc-review-bar` adaptada para `bottom: env(safe-area-inset-bottom, 0px)` pois `/escanear` não tem `.cc-bottom`) com **"Cancelar"** e **"Lançar {X} despesas"** em linha cheia, além de motivo `role="status"` quando desabilitado.
5. **Salvamento em lote:** envia apenas os itens marcados para `confirmScannedExpensesAction(items)` em transação única (tudo ou nada). Em caso de erro em qualquer item, nada é gravado e o erro aparece em `role="alert"` no topo preservando as edições.

#### Mockup ASCII — Passo 2 (Vários boletos)

**Desktop (1120px):**
```text
+------------------+------------------------------------------------------------------+
| Contas da Casa   | <- Despesas                                                      |
|                  | Escanear documento                                               |
| [ ] Dashboard    |                                                                  |
| [>] Despesas     | 3 boletos encontrados · 2 selecionados · R$ 548,90  [Trocar doc] |
| [ ] Importar     |                                                                  |
| [ ] Fechamento   | +--------------------------------------------------------------+ |
| [ ] Tipos        | | [x] Selecionar todos (2 de 3)                                | |
| [ ] Família      | | Aplicar a todos: [Tipo v] [Dono v] [Pagamento v] [Status v]  | |
|                  | +--------------------------------------------------------------+ |
|                  |                                                                  |
|                  | +--------------------------------------------------------------+ |
|                  | | [x] Página 1 · Companhia de Energia Elétrica     R$ 248,90   | |
|                  | |     Vence 18/11/2026 · Contas da casa · Jefferson · Pendente | |
|                  | |     [! Confira]                                   [ Editar ] | |
|                  | +--------------------------------------------------------------+ |
|                  | +--------------------------------------------------------------+ |
|                  | | [x] Página 2 · Internet Fibra                    R$ 150,00   | |
|                  | |     Vence 20/11/2026 · Contas da casa · Jefferson · Pendente | |
|                  | |                                                   [ Editar ] | |
|                  | +--------------------------------------------------------------+ |
|                  | +--------------------------------------------------------------+ |
|                  | | [ ] Página 3 · Condomínio                        R$ 150,00   | |
|                  | |     [!] Já existe uma despesa parecida neste mês.  [ Editar ] | |
|                  | +--------------------------------------------------------------+ |
|                  | ---------------------------------------------------------------- |
| [J] Jefferson    |                       [ Cancelar ]  [ Lançar 2 despesas ]      |
|     Família · 3  |                                                                  |
+------------------+------------------------------------------------------------------+
```

**Celular (390px):**
```text
+---------------------------------------+
| [<]       Escanear documento          |
+---------------------------------------+
| 3 boletos encontrados                 |
| 2 selecionados · R$ 548,90  [Trocar]  |
|                                       |
| +-----------------------------------+ |
| | [x] Selecionar todos (2 de 3)     | |
| | Aplicar a todos:                  | |
| | [Tipo v] [Dono v]                 | |
| | [Pagamento v] [Status v]          | |
| +-----------------------------------+ |
|                                       |
| +-----------------------------------+ |
| | [x] Pág. 1              R$ 248,90 | |
| | Companhia de Energia Elétrica     | |
| | Vence 18/11 · Contas · Jefferson  | |
| | [! Confira]            [ Editar ] | |
| +-----------------------------------+ |
| +-----------------------------------+ |
| | [x] Pág. 2              R$ 150,00 | |
| | Internet Fibra                    | |
| | Vence 20/11 · Contas · Jefferson  | |
| |                        [ Editar ] | |
| +-----------------------------------+ |
| +-----------------------------------+ |
| | [ ] Pág. 3              R$ 150,00 | |
| | Condomínio                        | |
| | [!] Já existe parecida [ Editar ] | |
| +-----------------------------------+ |
+---------------------------------------+
| [ Cancelar ] [ Lançar 2 despesas ]    |  <- .cc-review-bar fixa
+---------------------------------------+
```

### Passo 2 — Comprovante (casamento com pendente ou criação já paga)

Tela em dois blocos empilhados (`.cc-wrap` 880px, `gap: var(--space-5)`):

1. **Cartão "Pagamento lido" (`.cc-card`):**
   - Cabeçalho `.cc-card__head`: título `h2.title` **"Pagamento lido"** e botão `.cc-btn .cc-btn--secondary .cc-btn--sm` **"Trocar documento"** (volta ao Passo 1).
   - Se houver campo com baixa confiança (`conf < 0.80`) ou falha parcial: aviso em `var(--pending-soft)` / `var(--pending)` — *"Confira os dados lidos do comprovante."*
   - Se a data de pagamento lida (`paidOn`) cair em mês fechado: faixa `role="alert"` em `var(--danger-soft)` / `var(--danger)` — *"O mês {mês/ano} está fechado. Reabra o mês ou ajuste a data antes de salvar."* (desabilita **"Marcar como paga"**).
   - Campos lidos em grade `.cc-form`:
     - **Valor pago:** em `.cc-num` (ex.: `R$ 150,00`)
     - **Data do pagamento:** `dd/mm/aaaa` (ex.: `12/11/2026`)
     - **Favorecido / Recebedor:** texto (ex.: `Companhia de Água`)
     - **Meio** (quando identificado: Pix, TED, Boleto ou Cartão) e **Autenticação / ID** (quando identificado, em `.caption .cc-muted`).
2. **Lista "Despesas parecidas" (seção com `h2.title` **"Despesas parecidas"** + `.cc-list`):**
   - Exibe apenas despesas elegíveis da família (`family_id` da sessão, `deleted_at is null`, status pendente/atrasado, mês aberto, mesmo valor em centavos e vencimento dentro de ±45 dias), ordenadas por similaridade beneficiário × descrição e proximidade da data. **Nunca marca como paga sozinha.**
   - Cada item usa `<label className="cc-expense">` com override local `grid-template-columns: auto 36px 1fr auto` (mantendo `.cc-expense__icon` intacto na 2ª coluna e alvo ≥ 44px na linha inteira):
     - 1ª coluna: rádio (`<input type="radio" name="matchedExpense">`, `width: 18px; height: 18px; accent-color: var(--brand)`).
     - 2ª coluna: `.cc-expense__icon` (ponto `var(--chart-*)`).
     - 3ª coluna (`.cc-expense__main`): `.cc-expense__title` (descrição da despesa) + `.cc-expense__meta` (`{Avatar + dono}` · `vence dd/mm` · `{categoria/parcela}` · selo de correspondência em `.cc-role`, ex.: *"Mesmo valor e nome parecido"*).
     - 4ª coluna (`.cc-expense__side`): `.cc-expense__value .cc-num` + `StatusBadge` (**Pendente** ou **Atrasado**).
   - **Permissão:** membro comum só pode selecionar despesas próprias ou da Família; despesas de outro membro aparecem desabilitadas com aviso *"Apenas admin ou dono podem marcar despesas de outro membro."*
   - **Estado vazio (nenhuma despesa parecida):** bloco dentro de `.cc-card` em texto `.body .cc-muted`: *"Nenhuma despesa pendente parecida foi encontrada nos últimos ou próximos 45 dias. Você pode criar uma nova despesa já marcada como paga."*
3. **Subfluxo "Criar despesa já paga":**
   - Ao acionar **"Criar despesa já paga"**, abre na própria tela o formulário de revisão (mesmo layout de `05-lancar-despesa.md`) pré-preenchido com: **Descrição** = favorecido lido, **Valor** = valor lido, **Vencimento** = data do pagamento lida (ou hoje se ausente), **De quem é a despesa** = **quem escaneou** (padrão), **Status** = **Pago**, **Quem pagou** = **quem escaneou**, **Observação** = meio + ID/autenticação (se houver).
   - Inclui o campo visível **"Data do pagamento"** (`type="date"`, `.cc-field`, pré-preenchido com `paidOn` extraído do comprovante, editável e validado para não aceitar data futura nem mês fechado) para preservar `paid_at = paidOn` ao salvar via `saveExpense`.
4. **Rodapé de ações (`.cc-formfoot .cc-actions--wide`, ordem DOM: secundários primeiro, primário por último):**
   - **Quando há despesas parecidas:**
     - **Cancelar** (`.cc-btn--secondary`, volta para `/despesas`)
     - **Criar despesa já paga** (`.cc-btn--secondary`)
     - **Marcar como paga** (`.cc-btn--primary`, desabilitado até selecionar uma despesa no rádio ou se `paidOn` estiver em mês fechado; grava `paid_at` = data do comprovante e `paid_by_member_id` = quem confirmou).
   - **Quando está no estado vazio:**
     - **Cancelar** (`.cc-btn--secondary`, volta para `/despesas`)
     - **Criar despesa já paga** (`.cc-btn--primary`, único botão primário da tela).

#### Mockup ASCII — Passo 2 (Comprovante)

**Desktop (1120px):**
```text
+------------------+------------------------------------------------------------------+
| Contas da Casa   | <- Despesas                                                      |
|                  | Escanear documento                                               |
| [ ] Dashboard    |                                                                  |
| [>] Despesas     | +--------------------------------------------------------------+ |
| [ ] Importar     | | Pagamento lido                            [ Trocar documento ] | |
| [ ] Fechamento   | | Valor pago: R$ 150,00       Data do pagamento: 12/11/2026      | |
| [ ] Tipos        | | Favorecido: Companhia de Água · Pix · ID E1234567890         | |
| [ ] Família      | +--------------------------------------------------------------+ |
|                  |                                                                  |
|                  | Despesas parecidas                                               |
|                  | +--------------------------------------------------------------+ |
|                  | | (o) [•] Água                                      R$ 150,00  | |
|                  | |         [Casa] Família · vence 14/11 · Contas da casa        | |
|                  | |         [Mesmo valor e nome parecido]             [Pendente] | |
|                  | | ------------------------------------------------------------ | |
|                  | | ( ) [•] Energia                                   R$ 150,00  | |
|                  | |         [Casa] Família · vence 15/11 · Contas da casa        | |
|                  | |         [Mesmo valor]                             [Pendente] | |
|                  | +--------------------------------------------------------------+ |
|                  | (Estado vazio: "Nenhuma despesa pendente parecida foi encontrada  |
|                  |  nos últimos ou próximos 45 dias. Você pode criar uma nova...")  |
|                  | ---------------------------------------------------------------- |
| [J] Jefferson    | [ Cancelar ]    [ Criar despesa já paga ]   [ Marcar como paga ] |
|     Família · 3  |                                                                  |
+------------------+------------------------------------------------------------------+
```

**Celular (390px):**
```text
+---------------------------------------+
| [<]       Escanear documento          |
+---------------------------------------+
| +-----------------------------------+ |
| | Pagamento lido       [ Trocar ]   | |
| | Valor pago: R$ 150,00             | |
| | Data do pagamento: 12/11/2026     | |
| | Favorecido: Companhia de Água     | |
| | Meio: Pix                         | |
| +-----------------------------------+ |
|                                       |
| Despesas parecidas                    |
| +-----------------------------------+ |
| | (o) [•] Água            R$ 150,00 | |
| |     Família · vence 14/11         | |
| |     [Nome parecido]    [Pendente] | |
| | --------------------------------- | |
| | ( ) [•] Energia         R$ 150,00 | |
| |     Família · vence 15/11         | |
| |     [Mesmo valor]      [Pendente] | |
| +-----------------------------------+ |
|                                       |
| ------------------------------------- |
| [ Cancelar ]                          |
| [      Criar despesa já paga        ] |
| [        Marcar como paga           ] |
+---------------------------------------+
(Sem barra inferior cc-bottom)
```

### Falha na leitura

Exibida na própria tela `/escanear` em card de alerta (`role="alert"`, fundo `var(--danger-soft)`, borda `1px solid var(--danger)`, ícone Lucide + texto `var(--danger)`), **preservando o arquivo selecionado** no Passo 1:

- **Falha geral / ilegível:** *"Não conseguimos ler este documento. Tente uma foto mais nítida ou preencha à mão."*
- **Timeout:** *"O leitor demorou demais. Tente de novo ou preencha à mão."*
- **Arquivo grande (> 10 MB):** *"O arquivo passa de 10 MB. Envie uma imagem ou PDF menor."*
- **PDF com senha / formato inválido:** *"Não foi possível abrir este arquivo. Envie uma foto ou PDF sem senha (JPG, PNG, WebP, TIFF, HEIC ou PDF)."*
- **Ações (`.cc-formfoot .cc-actions--wide`, ordem DOM):** **"Lançar manualmente"** (`.cc-btn--secondary`, link → `/despesas/nova`) e **"Tentar de novo"** (`.cc-btn--primary`, reenvia ou volta ao Passo 1 com arquivo mantido).

#### Mockup ASCII — Falha

**Desktop (1120px) / Celular (390px):**
```text
Desktop (1120px):
+--------------------------------------------------------------+
| (!) Não conseguimos ler este documento. Tente uma foto mais  |
|     nítida ou preencha à mão.                                |
|                                                              |
|                [ Lançar manualmente ]  [ Tentar de novo ]    |
+--------------------------------------------------------------+

Celular (390px):
+-----------------------------------+
| (!) Não conseguimos ler este      |
|     documento. Tente uma foto     |
|     mais nítida ou preencha à mão.|
|                                   |
| [      Lançar manualmente       ] |
| [        Tentar de novo         ] |
+-----------------------------------+
```

### Sucesso

Ao confirmar no Passo 2 (seja **Lançar despesa**, **Marcar como paga** ou **Criar despesa já paga**), redireciona para `/despesas?mes=YYYY-MM` (no mês de referência da despesa criada ou paga) exibindo um banner no topo com `role="status"` (mesmo padrão visual de `ImportBatchBanner` em `04-despesas.md`: `var(--surface-raised)`, borda esquerda `4px solid var(--invest)` e botão fechar `X` ≥ 40px):

- **Vindo de 1 boleto:** *"Despesa lançada a partir do boleto."*
- **Vindo de N > 1 boletos:** *"{N} despesas lançadas a partir dos boletos."*
- **Vindo de comprovante (marcando existente):** *"Despesa marcada como paga a partir do comprovante."*
- **Vindo de comprovante (criando nova já paga):** *"Despesa lançada como paga a partir do comprovante."*

### Celular × Desktop (resumo responsivo, breakpoint `760px`)

| Aspecto | Desktop (`> 760px`) | Celular (`≤ 760px`) |
| --- | --- | --- |
| Ponto de entrada em `/despesas` | Botão secundário em `.cc-top .cc-actions` (`cc-hide-sm`) | Botão secundário no topo da lista (`cc-only-sm`, altura ≥ 44px) |
| Casca em `/escanear` | Menu lateral `.cc-side` (sem botão primário duplicado) | `.cc-mtop` com **"Voltar"** + título; sem `.cc-bottom` |
| Largura do conteúdo | `.cc-wrap` (`max-width: 880px`) | Coluna única, margens `var(--space-4)` (16px) |
| Seleção no Passo 1 | Dropzone tracejada + clique/arrasto | Botões **"Tirar foto"** (`capture="environment"`) e **"Escolher arquivo"** |
| Formulário Passo 2 Boleto | Grade `.cc-form` em 2 colunas | Coluna única, campos 44px, ações em linha cheia |
| Ações no rodapé | Alinhadas à direita (`.cc-formfoot`), secundários à esquerda do primário | `.cc-actions--wide` (`flex: 1 1 auto`) na mesma ordem DOM, em linha cheia quando quebram |

### Acessibilidade (a11y) e temas

- **Temas:** funciona nos temas claro e `[data-theme="dark"]` usando apenas tokens `var(--…)`, garantindo contraste ≥ 4,5:1 para texto e ≥ 3:1 para bordas de controles (`--line-strong`).
- **Foco e teclado:** anel de foco `2px solid var(--focus)` com `2px` de afastamento em botões, dropzone (`role="button"`, `tabIndex={0}`, ativa com `Enter`/`Espaço`), segmentado (`aria-pressed`), chips, selects e rádios.
- **Alvos de toque:** mínimo `40px` de altura em todos os controles (`44px` em `.cc-input`, `.cc-select`, **"Tirar foto"**, **"Escolher arquivo"** e linhas selecionáveis de `.cc-list`; `min-height: 40px` em `.cc-btn--sm`, `.cc-chip` e `.cc-seg button` no celular).
- **Semântica e leitores de tela:** `aria-live="polite"` e `role="status"` em *"Lendo documento…"* e no banner pós-redirecionamento; `role="alert"` nos erros e alerta de mês fechado; `aria-label` descritivo na dropzone, botão **"Voltar"** e rádios de seleção de despesa; cor nunca é o único sinal (status sempre ícone + palavra; alertas sempre ícone + mensagem).

### Cópias exatas

- **Pontos de entrada:** `"Escanear boleto ou comprovante"` · `"Preencher a partir de foto ou PDF"`
- **Topo e navegação:** `"← Despesas"` · `"Voltar"` · `"Escanear documento"`
- **Passo 1:** `"Boleto"` · `"Comprovante"` · `"Arraste o boleto ou comprovante aqui ou clique para selecionar"` · `"Tirar foto"` · `"Escolher arquivo"` · `"Trocar"` · `"Enquadre o boleto inteiro, com boa luz e sem reflexo."` · `"Cancelar"` · `"Ler documento"` · `"Lendo documento…"` · `"Na fila do leitor. Isso pode levar alguns segundos."`
- **Passo 2 — Boleto:** `"Conferir boleto"` · `"Trocar documento"` · `"Confira os campos marcados antes de lançar."` · `"Confira este dado no boleto."` · `"O valor ou vencimento da linha digitável difere do texto lido. Usamos os dados da linha; confira antes de salvar."` · `"Já existe uma despesa parecida neste mês. Confira antes de lançar para não duplicar."` · `"Algumas páginas do documento não puderam ser lidas. Confira os campos preenchidos."` · `"Despesa individual de {Nome}. Lançado por {usuário}."` · `'"Família" divide a despesa entre {participantes}, {regra}. Lançado por {usuário}.'` · `"Linha digitável: "` · `"Lançar despesa"`
- **Passo 2 — Vários boletos:** `"{N} boletos encontrados"` · `"Aplicar a todos"` · `"Selecionar todos"` · `"Confira"` · `"Editar"` · `"Fechar edição"` · `"Lançar {N} despesas"`
- **Passo 2 — Comprovante:** `"Pagamento lido"` · `"Trocar documento"` · `"Confira os dados lidos do comprovante."` · `"O mês {mês/ano} está fechado. Reabra o mês ou ajuste a data antes de salvar."` · `"Despesas parecidas"` · `"Nenhuma despesa pendente parecida foi encontrada nos últimos ou próximos 45 dias. Você pode criar uma nova despesa já marcada como paga."` · `"Apenas admin ou dono podem marcar despesas de outro membro."` · `"Data do pagamento"` · `"Marcar como paga"` · `"Criar despesa já paga"`
- **Falha:** `"Não conseguimos ler este documento. Tente uma foto mais nítida ou preencha à mão."` · `"O leitor demorou demais. Tente de novo ou preencha à mão."` · `"O arquivo passa de 10 MB. Envie uma imagem ou PDF menor."` · `"Não foi possível abrir este arquivo. Envie uma foto ou PDF sem senha (JPG, PNG, WebP, TIFF, HEIC ou PDF)."` · `"Tentar de novo"` · `"Lançar manualmente"`
- **Sucesso:** `"Despesa lançada a partir do boleto."` · `"{N} despesas lançadas a partir dos boletos."` · `"Despesa marcada como paga a partir do comprovante."` · `"Despesa lançada como paga a partir do comprovante."`
