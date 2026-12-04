# 05 · Lançar despesa — `/despesas/nova` e `/despesas/[id]`

Protótipo: `docs/design/telas/NovaDespesa.dc.html`. `cc-wrap` com largura máx. **880px**. No celular:
cabeçalho com botão "Voltar" (→ `/despesas`), título "Lançar despesa"; sem barra inferior.
Edição (`/despesas/[id]`): mesmo formulário, título "Editar despesa", botão primário "Salvar despesa".

## Desktop: cabeçalho

Link "← Despesas" (`label`) e `heading` **"Lançar despesa"**.

## Formulário (`cc-card`, gap 24px) — ordem

Aprovado pelo Jefferson em 2026-12-02 (pedido: "no celular fica muito bagunçado"). O formulário é dividido em
**seções com título** (`h2`, 13px, `cc-muted`): **Despesa · Classificação · Pagamento · Repetição · Observação (opcional)**.
No **celular** o `cc-card` externo some (sem borda nem fundo) e cada seção vira um cartão agrupado com o título
fora dele, como uma lista agrupada do iOS; no **desktop** continua um único cartão, com os títulos como separadores.

1. **Despesa** — grade `cc-form`:
   - **Descrição** (largura total; texto).
   - **Valor** (`MoneyInput` com prefixo R$, `inputmode=decimal`; hint **"Valor de cada parcela."**).
   - **Vencimento** (`type=date`).
2. **Classificação**:
   - Fieldset **Tipo de despesa**: chips de categoria (ponto `chart-*` + nome, um selecionado por vez; **nenhum vem pré-selecionado** ao lançar — erro "Selecione um tipo de despesa" se faltar; ao editar, mantém o tipo salvo) + chip-link
     **"+ Novo tipo"** (→ `/tipos`).
   - **De quem é a despesa** (chips com avatar): um por membro (o usuário vê "(você)") +
     **"Família (dividir)"**. Hint: **"Família" divide a despesa entre {participantes}, {regra}. Lançado por {usuário}.**
3. **Pagamento** — grade `cc-form`:
   - **Forma de pagamento** (`select`: lê apenas as **formas ativas** cadastradas da família, ex.: Nubank, Bradesco, Inter…; formas arquivadas não aparecem para novos lançamentos). Ao selecionar um cartão com dias de fechamento e vencimento configurados, o formulário sugere automaticamente o mês de referência e a data de vencimento a partir da data atual (regra de fatura); o usuário pode alterar livremente. Cartão sem dias configurados mantém o comportamento padrão.
   - **Status** — segmentado **Pendente | Pago** (largura total no celular).
   - **Quem pagou** — `select` de membros; **só aparece quando o status é Pago**.
   - **Comprovante de pagamento (opcional)** — ver abaixo.
4. **Repetição** (bloco com dois interruptores, no lugar das caixas de seleção):
   - **"Compra parcelada"** → campos **Parcela atual** e **Total de parcelas** (numéricos).
   - Caption dinâmica: "Gera a parcela 8 de 8 em dezembro 2026 automaticamente. Comprometido nos
     próximos meses: R$ 1.088,00."
   - **"Repetir todo mês (despesa recorrente)"**.
5. **Observação (opcional)** — `placeholder="Ex.: inclui seguro"`, largura total (o rótulo é só para leitor de tela; o título da seção o substitui).
6. Rodapé (`cc-formfoot`, à direita): **Cancelar** (secundário) ·
   **Salvar e lançar outra** (secundário, oculto no celular) · **Lançar despesa** (primário). Na edição, **Excluir despesa** (perigo) fica à esquerda no desktop.
   **No celular** o rodapé é **fixo na base da tela** (fundo translúcido com desfoque, respeita a área segura do iPhone) e só tem **Cancelar** e o botão primário em largura igual; na edição, **Excluir despesa** vem como último botão, abaixo do formulário.

## Comprovante de pagamento (aprovado em 2026-12-02)

- Um arquivo por despesa, **opcional**, em qualquer status. Aceita PDF, JPG, PNG ou WebP até **10 MB** (o tipo é checado pelo conteúdo no servidor). No celular, o seletor do sistema oferece câmera e galeria.
- Sem arquivo: botão tracejado **"Anexar comprovante"** + hint "PDF ou foto (JPG, PNG, WebP), até 10 MB. O arquivo é apagado 60 dias depois de anexado; o registro da despesa fica."
- Com arquivo escolhido (ainda não salvo): nome, tamanho e "será anexado ao salvar", com **Trocar** e **Remover**.
- Despesa salva com comprovante: nome e tamanho, com **Ver** (abre o arquivo em outra aba), **Trocar** e **Remover**. A troca e a remoção só valem ao clicar em **Salvar despesa**.
- O arquivo é gravado depois da despesa. Se a despesa for salva e o anexo falhar, a tela abre na edição da despesa com o aviso "A despesa foi salva, mas o comprovante não foi anexado. Anexe-o de novo abaixo." (evita salvar duas vezes).
- Em despesas parceladas ou recorrentes, o comprovante vale só para a despesa editada, não para as parcelas seguintes.
- `GET /despesas/[id]/comprovante` entrega o arquivo só a membros ativos da mesma família (`?baixar=1` força o download). Mesma regra de edição da despesa; mês fechado bloqueia anexar, trocar e remover.
- **Prazo de 60 dias** (pedido do Jefferson em 2026-12-02): o arquivo é apagado 60 dias depois de anexado; o registro da despesa (valor, status, quem pagou, observação) continua. O hint do campo diz isso e, na edição, o cartão do comprovante mostra "· será apagado em N dias". A limpeza roda dentro do app (`src/instrumentation.ts`): 1 minuto depois da partida e a cada 6 horas; prazo ajustável por `RECEIPT_RETENTION_DAYS` (padrão 60). Vale só para comprovantes de despesas; as notas fiscais das garantias não são apagadas. Apagar é definitivo (sem lixeira).
- Os arquivos ficam no mesmo volume das notas das garantias (`WARRANTY_FILES_DIR`, volume Docker `garantias`) — **incluir no backup**. Excluir a despesa não apaga o arquivo; trocar ou remover o comprovante, sim.

## Regras

- Valor é o de **cada parcela** (decidido pelo design).
- Parcelado gera as parcelas futuras no mesmo grupo; editar/excluir pergunta "Só esta" ou "Esta e as próximas".
- Erro de valor: "Informe um valor maior que zero."
- **Validação do formulário:** todos os campos obrigatórios ou inválidos mostram mensagem inline em pt-BR (`aria-invalid` e `aria-describedby`), um resumo no topo (`role="alert"`) e foco automático no primeiro campo com erro:
  - Descrição vazia: "Descrição é obrigatória" (ou > 200 caracteres: "Descrição deve ter no máximo 200 caracteres.").
  - Valor vazio ou `<= 0`: "Informe um valor maior que zero."
  - Vencimento vazio ou inválido: "Data de vencimento é obrigatória" / "Data de vencimento inválida."
  - Tipo de despesa não selecionado: "Selecione um tipo de despesa".
  - Quem pagou vazio quando status = Pago: "Selecione quem pagou."
  - Parcelas inválidas: "Parcela atual deve ser pelo menos 1", "Total de parcelas deve ser pelo menos 1", "A parcela atual não pode ser maior que o total de parcelas."
  - Observação > 500 caracteres: "Observação deve ter no máximo 500 caracteres."
- **Retorno da gravação e erros:**
  - Só o botão clicado entra em estado de carregamento ("Lançando…" / "Salvando…"); se o envio passar de 30 s sem resposta, exibe o aviso `"Está demorando mais que o normal. Confira a lista de despesas antes de lançar de novo."` com link para `/despesas`, mantendo o envio ativo.
  - Ao voltar para `/despesas` após criar/editar/excluir (`?salva=...`), a lista exibe um banner de sucesso (`role="status"`): `"Despesa lançada."`, `"N parcelas lançadas."`, `"Despesa recorrente lançada."`, `"Despesa atualizada."` ou `"Despesa excluída."`.
  - Em **"Salvar e lançar outra"**, a confirmação aparece no topo do próprio formulário limpo (`"Despesa lançada. Você pode lançar outra."`, etc.).
  - Em erro do servidor ou de rede, exibe alerta amigável no topo do formulário (`role="alert"`) mantendo tudo o que foi digitado.
- Membro comum só edita as próprias e as da Família; admin/dono editam todas.
- **Formas de pagamento e sugestão de fatura**: apenas formas ativas são listadas no formulário. Se a forma escolhida for um cartão com dia de fechamento e dia de vencimento, o sistema sugere o mês e o vencimento da despesa aplicando a regra da fatura a partir da data de hoje: compra com dia ≤ fechamento entra na fatura que fecha no mesmo mês, dia > fechamento na do mês seguinte; vencimento no mesmo mês do fechamento se vencimento > fechamento, senão no mês seguinte; dia inexistente ajustado ao último dia do mês; o mês da despesa (`reference_month`) é o mês do vencimento (ver detalhes e exemplos em `docs/specs/02-regras-calculo.md`). No formulário isso é apenas uma sugestão inicial e o usuário tem total liberdade para manter ou alterar os valores sugeridos. Cartão sem dias configurados mantém o comportamento padrão.

## Itens da fatura do cartão (`/despesas/[id]`, só edição de despesa com forma tipo cartão)

> Layout novo, **aguardando aprovação do Jefferson** (aprovado só como proposta de funcionamento).

Abaixo do formulário aparece o cartão **"Itens da fatura"** quando a forma de pagamento da despesa é do tipo cartão. Os itens ficam ligados à despesa (`expense_items`) e **não são despesas**: dashboard, fechamento e divisão contam só o total da fatura.

- **Cabeçalho:** título "Itens da fatura"; linha de conferência: `Itens R$ X de R$ Y · confere` / `· faltam R$ Z` / `· passam R$ Z` (só informa, nunca bloqueia); nota *"Os itens não somam de novo no mês: só o total da fatura conta."*
- **Botões** (quem pode editar a despesa e mês aberto): secundário **Adicionar item**; primário **Importar da fatura (PDF, foto ou CSV)**.
- **Lista:** data `dd/mm`, descrição (+ ` · 3 de 10` quando parcelado), valor, **Editar**, **Excluir**. Vazio: *"Importe a fatura ou adicione os lançamentos à mão para conferir o total."*
- **Adicionar/Editar:** data da compra, descrição, valor (estorno em negativo), parcela opcional (N de M).
- **Importar:** envia PDF/JPG/PNG/WebP (até 10 MB) para a Indra OCR; abre a **revisão**: cada linha com "Incluir", campos editáveis, selos **Já lançado** (igual a item existente, vem desmarcada) e **Confira** (baixa confiança). Linhas de pagamento, saldo anterior e total vêm desmarcadas. Botão **Salvar N itens**; nada é gravado antes disso. OCR fora do ar: mensagem padrão e lançamento manual.
- **Parcelas:** "N de M" é só informativo; não gera despesas futuras.
