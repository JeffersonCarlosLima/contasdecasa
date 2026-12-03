# Guia de Deploy e Operações — Contas da Casa

Este documento descreve a arquitetura de produção no servidor **Hostinger (`srv2196476`)**, o checklist pré-deploy, o procedimento padrão passo a passo, estratégias de rollback, proibições estritas e o ambiente de QA local.

> [!NOTE]
> O servidor **Oracle** (`serverx`, ARM `aarch64`) **não é mais o servidor de produção** do Contas da Casa. Ele permanece apenas como host da API **Indra OCR** (`https://ocr.rootflow.pro`, via túnel `ServerOracle`).

---

## 1. Arquitetura de Produção (Hostinger `srv2196476`)

- **Servidor e Arquitetura**:
  - Hostinger `srv2196476`, arquitetura **`x86_64`**, Ubuntu 26.04.1 LTS.
  - O build das imagens Docker deve ser feito **no próprio Hostinger (`x86_64`)**. **Nunca** copie imagens prontas do Oracle (`aarch64`/ARM).
  - Acesso operacional via script local (aceita stdin direto para `tar`/pipe, sem exibir chaves ou `.env`):
    ```bash
    bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' "comando"
    ```
- **Aplicação (`contasdecasa-app`)**:
  - Imagem Docker multi-stage `node:22-alpine` (`contasdecasa-app:0.1.0`), executando Next.js standalone na porta interna `3000`.
  - Único diretório do app em `/DATA/Documents/projetos/`: `/DATA/Documents/projetos/contasdecasa` (as pastas irmãs são `_backup`, `_migracao`, `deploy-api` e `menuaux`, intocáveis).
  - O `compose.yaml` do servidor é **específico do Hostinger** (limites `0.75` CPU / `512M` RAM, rede `postgresql-fafn_default`, serviço `migrate` com `profiles: ["tools"]`) e **não pode ser sobrescrito**.
  - **Injeção de variáveis:** o `compose.yaml` carrega variáveis via `env_file: - .env` (tanto em `app` quanto em `migrate`); `environment:` define apenas `NODE_ENV`, `PORT='3000'` e `HOSTNAME='0.0.0.0'`. **Não é preciso editar `compose.yaml`** para incluir novas variáveis — basta atualizar `.env` (`chmod 600`) e recriar o container.
  - Publica somente em loopback: `127.0.0.1:3052->3000` (via `APP_PORT=3052`).
  - Healthcheck embutido: `wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1`.
- **Banco de Dados PostgreSQL**:
  - Container compartilhado `postgresql-fafn-postgresql-1` (PostgreSQL 17), na rede externa `postgresql-fafn_default`.
  - O Contas da Casa usa os schemas `public` (tabelas do app) e `drizzle` (`__drizzle_migrations`), sem `search_path` na `DATABASE_URL`.
  - O mesmo PostgreSQL hospeda outros projetos (como `menuaux`, no schema `menuaux`).
- **Túnel Público e Proxy**:
  - Cloudflare Tunnel **`vps-hostinger`** (`cloudflared-f2h0-cloudflared-1`, `network_mode: host`) encaminha `127.0.0.1:3052` para `https://contasdecasa.rootflow.pro`.
  - Nenhuma porta web da aplicação fica exposta diretamente na internet.
- **Integração OCR (`Indra OCR`)**:
  - A API `indra-ocr` continua rodando no servidor Oracle e responde publicamente em `https://ocr.rootflow.pro`.
  - Por isso, `OCR_API_URL` no `.env` do Hostinger aponta para a URL pública `https://ocr.rootflow.pro`.

---

## 2. Pré-requisitos para Deploy

Nenhum deploy deve ser iniciado sem cumprir todos os itens abaixo:

1. **Testes, Lint e Typecheck locais**:
   ```bash
   pnpm test && pnpm lint && pnpm typecheck
   ```
2. **Revisão cruzada aprovada** entre os agentes.
3. **Validação funcional no QA local** (`http://localhost:3100` ou navegador/E2E) em mobile (390px) e desktop (1120px), temas claro e escuro.
4. **Build de produção local validado** (com o QA local parado):
   ```bash
   pnpm build
   ```
5. **Autorização explícita** do responsável pelo projeto.

---

## 3. Passo a Passo do Deploy no Hostinger

> [!IMPORTANT]
> Não utilize o `scripts/deploy.sh` legado (escrito para o Oracle). Execute o fluxo abaixo com `hostinger.sh`, preservando `compose.yaml`, `compose.override.yaml` e `.env*` do servidor.

Definimos um atalho apenas para leitura dos comandos abaixo:

#### Arquivos das notas fiscais (`/garantias`)
Os PDFs/fotos ficam no volume Docker `garantias` (não no PostgreSQL). Faça também o backup do volume:
```bash
$SSH_CMD "docker run --rm -v contasdecasa_garantias:/dados -v $BACKUP_DIR:/backup alpine tar czf /backup/garantias_${DATA_HORA}.tgz -C /dados ."
```
(o nome do volume é `<projeto>_garantias`; confira com `docker volume ls`). No `.env` do servidor defina `OCR_API_TOKEN` e,
se a URL pública da Indra não for usada, `OCR_API_URL` (o `127.0.0.1:8766` do Oracle não é alcançável de dentro do container).
```bash
HOSTINGER="bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh'"
DEPLOY_DIR="/DATA/Documents/projetos/contasdecasa"
```

### Passo 1: Backup Prévio do Banco (`pg_dump`)

Leia as credenciais de `DATABASE_URL` no `.env` da aplicação (em variáveis locais no shell remoto, sem imprimir a senha) e gere o dump no container `postgresql-fafn-postgresql-1`:

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
  set -euo pipefail
  mkdir -p /DATA/Documents/backups
  DB_URL="$(awk -F= "\$1==\"DATABASE_URL\"{sub(/^[^=]*=/,\"\"); print; exit}" /DATA/Documents/projetos/contasdecasa/.env | tr -d "\r\"'\''")"
  DB_NO_PROTO="${DB_URL#*://}"
  DB_CREDS="${DB_NO_PROTO%%@*}"
  DB_HOST_PATH="${DB_NO_PROTO#*@}"
  DB_USER="${DB_CREDS%%:*}"
  DB_PASS="${DB_CREDS#*:}"
  DB_NAME="${DB_HOST_PATH#*/}"
  DB_NAME="${DB_NAME%%\?*}"
  OUT="/DATA/Documents/backups/contasdecasa-pre-deploy-$(date +%Y-%m-%d_%H%M%S).sql"
  docker exec -e PGPASSWORD="$DB_PASS" postgresql-fafn-postgresql-1 \
    pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl > "$OUT"
  test -s "$OUT"
  tail -n 10 "$OUT" | grep -q "PostgreSQL database dump complete"
  ls -lh "$OUT"
'
```

> [!CAUTION]
> Se o arquivo de backup não for criado, estiver vazio ou não terminar com `-- PostgreSQL database dump complete`, **aborte o deploy imediatamente**.

### Passo 2: Tag da Imagem Anterior para Rollback

Preserve a imagem atual antes do novo build (ex.: `contasdecasa-app:pre-ocr` ou `contasdecasa-app:pre-release`):

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
  if docker image inspect contasdecasa-app:0.1.0 >/dev/null 2>&1; then
    docker tag contasdecasa-app:0.1.0 contasdecasa-app:pre-release
    docker images contasdecasa-app --format "{{.Repository}}:{{.Tag}} {{.ID}}"
  fi
'
```

### Passo 3: Envio do Código via `git archive` (sem sobrescrever arquivos do Hostinger)

> [!WARNING]
> **Confira o commit em produção e faça rebase antes do `git archive`:** extrair `git archive` sobre uma árvore de outro commit (ex.: servidor em `868518f` e branch local baseada em commit anterior) deixa arquivos adicionados entre esses commits órfãos no disco (ex.: `DescriptionCell.tsx`), quebrando o build TypeScript e podendo regredir correções recentes.

Exclua explicitamente `compose.yaml`, `compose.override.yaml`, `.env*` e `node_modules` (o `hostinger.sh` aceita stdin direto no pipe):

```bash
git archive --format=tar HEAD \
  | bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
    "tar -x -C /DATA/Documents/projetos/contasdecasa --exclude=compose.yaml --exclude=compose.override.yaml --exclude='.env*' --exclude=node_modules"
```

Se precisar restaurar a working tree do servidor sem perder `compose.yaml` nem `.env*`: faça backup dos dois antes e rode `git checkout -- . ":!compose.yaml"` e `git clean -fd -e ".env*" -e "compose*"` (**nunca** use `-x`).

Confirme que `compose.yaml` e `.env` permanecem no lugar (sem exibir conteúdo do `.env`):

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "ls -la /DATA/Documents/projetos/contasdecasa/compose.yaml /DATA/Documents/projetos/contasdecasa/.env"
```

### Passo 4: Variáveis do OCR no `.env` do Servidor (ANTES do `up`)

Como o `compose.yaml` do Hostinger lê `.env` via `env_file: - .env`, **não é preciso editar o `compose.yaml`** para novas variáveis. Basta atualizar `/DATA/Documents/projetos/contasdecasa/.env` (mantendo `chmod 600`) antes de subir o container:

- `OCR_API_URL=https://ocr.rootflow.pro` (URL pública, porque a API `indra-ocr` fica no Oracle)
- `OCR_API_TIMEOUT_MS=180000`
- `OCR_MAX_PAGES=20`
- `OCR_API_TOKEN` (mesmo token configurado no `indra-ocr` do Oracle; nunca imprimir nem logar o valor)

Para conferir apenas os **nomes** configurados no `.env` remoto:

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "cut -d= -f1 /DATA/Documents/projetos/contasdecasa/.env | grep -E '^(APP_|DATABASE_URL|BETTER_AUTH_|OCR_)' | sort"
```

### Passo 5: Build no Servidor (`x86_64`) e Migrations (`profile tools`)

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
  set -euo pipefail
  cd /DATA/Documents/projetos/contasdecasa
  docker compose build app migrate
  docker compose --profile tools run --rm migrate
'
```

> [!CAUTION]
> Se o `migrate` falhar, **não execute o `up` do `app`**. O container antigo continua no ar até investigar os logs ou restaurar o backup.

### Passo 6: Subir Somente o Serviço `app`

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "cd /DATA/Documents/projetos/contasdecasa && docker compose up -d --no-deps app"
```

### Passo 7: Verificações Pós-Deploy

```bash
# 1. Healthcheck local e público (esperado: 200 {"ok":true})
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "curl -fsS http://127.0.0.1:3052/api/health && echo ''"
curl -fsS https://contasdecasa.rootflow.pro/api/health && echo ""

# 2. Rota /escanear (esperado: 307 para /entrar sem sessão ou 200 autenticado)
curl -s -o /dev/null -w "escanear=%{http_code}\n" https://contasdecasa.rootflow.pro/escanear

# 3. printenv somente com NOMES das variáveis no container (jamais valores)
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "docker exec contasdecasa-app printenv | cut -d= -f1 | sort | grep -E '^(APP_|DATABASE_URL|BETTER_AUTH_|OCR_)'"

# 4. Alcance da API indra-ocr (no Oracle) a partir do container no Hostinger
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "docker exec contasdecasa-app wget -qO- https://ocr.rootflow.pro/health && echo ''"

# 5. Estado do container contasdecasa-app e integridade do menuaux (200)
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "docker inspect contasdecasa-app --format '{{.Name}} | Status={{.State.Status}} | Restarts={{.RestartCount}} | Health={{.State.Health.Status}}'"
curl -s -o /dev/null -w "menuaux=%{http_code}\n" https://menuaux.com.br/api/health
```

---

## 4. Procedimento de Rollback

### Cenário A: Falha antes do `docker compose up -d --no-deps app`
- O container anterior segue ativo sem interrupção.

### Cenário B: Regressão na aplicação (sem alteração destrutiva de banco)
1. Reaplique a tag anterior preservada no Passo 2 e recrie somente o `app`:
   ```bash
   bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
     set -euo pipefail
     cd /DATA/Documents/projetos/contasdecasa
     docker tag contasdecasa-app:pre-release contasdecasa-app:0.1.0
     docker compose up -d --no-deps --no-build --force-recreate app
   '
   ```
2. Caso precise reconstruir a partir de um commit anterior, envie o código com `git archive --format=tar <commit-anterior>` **mantendo as exclusões** de `compose.yaml`, `compose.override.yaml`, `.env*` e `node_modules`.

### Cenário C: Migration incompatível / corrupção de dados
1. Restaure o dump `.sql` gerado no Passo 1 no container `postgresql-fafn-postgresql-1` (preservando o schema `menuaux`).
2. Execute o rollback da imagem conforme o Cenário B e repita as verificações do Passo 7.

---

## 5. Proibições Estritas em Produção

- **NUNCA rodar `pnpm db:seed` em produção.**
- **NUNCA tocar em outros containers/serviços do Hostinger:** `menuaux` (`menuaux-app`), Postgres (`postgresql-fafn-postgresql-1`), `cloudflared` (`cloudflared-f2h0-cloudflared-1`) e `deploy-api` são intocáveis.
- **NUNCA sobrescrever `compose.yaml`, `compose.override.yaml` ou `.env*` do servidor.**
- **NUNCA copiar imagens Docker do Oracle (`aarch64`) para o Hostinger (`x86_64`).**
- **NUNCA usar `pkill -f`**: encerre processos somente pelo PID individual.
- **NUNCA exibir, logar ou comitar segredos** (chaves SSH, conteúdo de `.env`, `OCR_API_TOKEN`, `DATABASE_URL` com senha).

---

## 6. Ambiente de QA Local

O ambiente de QA local serve para validações pontuais e testes com banco isolado e dados de desenvolvimento.

### Subir o QA Local

1. **Inicializar o cluster PostgreSQL temporário na porta 55433**:
   ```bash
   rm -rf /tmp/cc-pg-qa-data /tmp/cc-pg-qa.log
   /home/jefferson/bin/initdb -D /tmp/cc-pg-qa-data -U postgres -A trust
   /home/jefferson/bin/pg_ctl -D /tmp/cc-pg-qa-data -o "-p 55433 -k /tmp" -l /tmp/cc-pg-qa.log start
   ```

2. **Aplicar Migrations e Seed no QA**:
   ```bash
   DATABASE_URL="postgres://postgres@localhost:55433/postgres" pnpm db:migrate
   DATABASE_URL="postgres://postgres@localhost:55433/postgres" BETTER_AUTH_URL="http://localhost:3100" APP_URL="http://localhost:3100" pnpm db:seed
   ```

3. **Iniciar o Next Dev na porta 3100**:
   ```bash
   rm -rf .next

   setsid env DATABASE_URL="postgres://postgres@localhost:55433/postgres" \
              BETTER_AUTH_URL="http://localhost:3100" \
              APP_URL="http://localhost:3100" \
              PORT=3100 \
              pnpm next dev -p 3100 </dev/null >/tmp/cc-next-qa.log 2>&1 &
   ```

4. **Credenciais do Seed de QA**:
   - Dono: `jefferson@exemplo.com` / `senha-dev-contas`
   - Admin: `lorrane@exemplo.com` / `senha-dev-contas`
   - URL: `http://localhost:3100`

### Derrubar o QA Local

1. **Descobrir os PIDs em execução**:
   ```bash
   ps -ef | grep -E "postgres.*55433|next.*3100" | grep -v grep
   ```
2. **Encerrar os processos por PID**:
   ```bash
   kill <PID_NEXT_DEV>
   /home/jefferson/bin/pg_ctl -D /tmp/cc-pg-qa-data stop
   ```
3. **Limpar arquivos temporários**:
   ```bash
   rm -rf /tmp/cc-pg-qa-data /tmp/cc-pg-qa.log /tmp/cc-next-qa.log
   ```
