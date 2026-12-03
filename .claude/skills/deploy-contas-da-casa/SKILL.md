---
name: deploy-contas-da-casa
description: Como realizar o deploy em produção do Contas da Casa no servidor Hostinger srv2196476 (x86_64, Docker Compose, PostgreSQL compartilhado postgresql-fafn-postgresql-1 e Cloudflare Tunnel vps-hostinger). Use ao publicar novas versões, fazer rollback ou gerenciar o QA local.
---

# Deploy do Contas da Casa (Hostinger `srv2196476`)

Instruções operacionais para publicação em produção da aplicação **Contas da Casa** (`contasdecasa-app`). Para a arquitetura completa e detalhes aprofundados, consulte [docs/deploy.md](file:///home/jefferson/Documentos/contasdecasa/docs/deploy.md).

> [!NOTE]
> O servidor **Oracle** (`serverx`, `aarch64`) **não é mais a produção** do Contas da Casa; ele permanece apenas como host da API `indra-ocr` (acessível publicamente em `https://ocr.rootflow.pro`). A produção do Contas da Casa roda no **Hostinger `srv2196476` (`x86_64`)**.

## Regras de Ouro (Invioláveis)

1. **Nunca executar seed em produção**: `pnpm db:seed` jamais deve ser executado no banco de produção.
2. **Nunca tocar em outros serviços do Hostinger**: nunca mexa em `menuaux` (`menuaux-app`), Postgres (`postgresql-fafn-postgresql-1`), `cloudflared` (`cloudflared-f2h0-cloudflared-1`) nem `deploy-api`.
3. **Build sempre no Hostinger (`x86_64`)**: nunca copie imagens Docker prontas do Oracle (`aarch64`/ARM).
4. **Nunca sobrescrever o `compose.yaml` nem `.env*` do servidor**: o `compose.yaml` em `/DATA/Documents/projetos/contasdecasa` é específico do Hostinger. Toda extração via `git archive` deve excluir `compose.yaml`, `compose.override.yaml`, `.env*` e `node_modules`.
5. **Nunca usar `pkill -f`**: encerre processos exclusivamente pelo PID.
6. **Sem segredos no Git nem em logs**: nunca exiba, logue ou comite chaves SSH, conteúdo de `.env` ou `OCR_API_TOKEN`.
7. **Backup sempre antes**: toda publicação exige backup via `pg_dump` conferido antes de alterar código ou schema.
8. **Deploy exige autorização**: não publique sem aval explícito do responsável pelo projeto.

---

## Acesso ao Servidor

Use exclusivamente o wrapper de acesso do Hostinger (aceita stdin direto para `tar`/pipe, sem jamais ler ou imprimir chaves/.env):

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' "COMANDO"
```

- **Diretório único do app no servidor:** `/DATA/Documents/projetos/contasdecasa` (demais pastas em `/DATA/Documents/projetos/`: `_backup`, `_migracao`, `deploy-api` e `menuaux` — não tocar).
- **Container da aplicação:** `contasdecasa-app` (imagem `contasdecasa-app:0.1.0`, porta `127.0.0.1:3052->3000`).
- **Variáveis no Compose:** o `compose.yaml` do servidor injeta variáveis via `env_file: - .env` (em `app` e `migrate`); `environment:` define apenas `NODE_ENV`, `PORT='3000'` e `HOSTNAME='0.0.0.0'`. **Não é necessário editar `compose.yaml`** para adicionar novas variáveis — basta atualizar `.env` (`chmod 600`) e recriar o container.
- **Banco PostgreSQL:** container `postgresql-fafn-postgresql-1`, rede externa `postgresql-fafn_default` (schemas `public` e `drizzle`).
- **Túnel público:** `vps-hostinger` (`cloudflared-f2h0-cloudflared-1`) → `https://contasdecasa.rootflow.pro`.

---

## Pré-requisitos Verificáveis

Antes do deploy, valide testes, lint, typecheck e build local (com o QA local parado):

```bash
pnpm test && pnpm lint && pnpm typecheck
pnpm build
```

---

## Procedimento de Deploy no Hostinger

> [!IMPORTANT]
> Não use `scripts/deploy.sh` legado (ele foi escrito para a infraestrutura antiga do Oracle e não exclui `compose.yaml`). Siga o fluxo abaixo com `hostinger.sh`.

### 1. Backup prévio do banco (`pg_dump`)

Gere e valide o backup a partir da `DATABASE_URL` do `.env` da aplicação (em variáveis, sem imprimir a senha) no container `postgresql-fafn-postgresql-1`:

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

### 2. Tag da imagem anterior para rollback

Salve uma tag da imagem `contasdecasa-app:0.1.0` atual antes de reconstruir (ex.: `pre-ocr` ou `pre-<release>`):

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
  if docker image inspect contasdecasa-app:0.1.0 >/dev/null 2>&1; then
    docker tag contasdecasa-app:0.1.0 contasdecasa-app:pre-release
    docker images contasdecasa-app --format "{{.Repository}}:{{.Tag}} {{.ID}}"
  fi
'
```

### 3. Envio do código preservando `compose.yaml` e `.env*`

> [!WARNING]
> **Sempre confira o commit em produção e faça rebase antes do `git archive`:** extrair `git archive` sobre uma árvore de outro commit (ex.: servidor à frente da branch local) deixa arquivos intermediários órfãos no disco (causando erro de build no TypeScript) e pode regredir correções recentes.

```bash
git archive --format=tar HEAD \
  | bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
    "tar -x -C /DATA/Documents/projetos/contasdecasa --exclude=compose.yaml --exclude=compose.override.yaml --exclude='.env*' --exclude=node_modules"
```

Caso precise restaurar a working tree do servidor após sobreposição acidental (sem perder `compose.yaml` nem `.env*`): faça backup dos dois antes e rode `git checkout -- . ":!compose.yaml"` seguido de `git clean -fd -e ".env*" -e "compose*"` (**nunca** use `-x`).

### 4. Variáveis do OCR no `.env` do servidor (ANTES do `up`)

O `compose.yaml` do Hostinger injeta `.env` via `env_file: - .env` (sem precisar editar o `compose.yaml`). Garanta que `.env` tenha `chmod 600` e contenha `OCR_API_URL`, `OCR_API_TIMEOUT_MS`, `OCR_MAX_PAGES` e `OCR_API_TOKEN` **sem imprimir valores**:

- `OCR_API_URL=https://ocr.rootflow.pro` (URL pública, pois a API `indra-ocr` roda no Oracle)
- `OCR_API_TIMEOUT_MS=180000`
- `OCR_MAX_PAGES=20`
- `OCR_API_TOKEN` (mesmo token do `indra-ocr` no Oracle; adicione ao `.env` do Hostinger sem expor em logs)

Conferir apenas os **nomes** presentes no `.env`:

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "cut -d= -f1 /DATA/Documents/projetos/contasdecasa/.env | grep -E '^(APP_|DATABASE_URL|BETTER_AUTH_|OCR_)' | sort"
```

### 5. Build no Hostinger (`x86_64`), Migrate (`profile tools`), trava de migrations e `up` só do `app`

> [!IMPORTANT]
> Sempre construa `app` e `migrate` juntos (`docker compose build app migrate` — **nunca** só `app`), pois o `Dockerfile` copia `drizzle/` para dentro da imagem `migrate` em tempo de build. Após o `migrate` e **antes** do `up -d`, a trava abaixo confere se o banco tem exatamente o mesmo número de migrations do `drizzle/meta/_journal.json` em disco; se divergir, aborta sem recriar o `app` (o container antigo segue no ar).

```bash
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
  set -euo pipefail
  cd /DATA/Documents/projetos/contasdecasa
  docker compose build app migrate
  docker compose --profile tools run --rm migrate
  DB_URL="$(awk -F= "\$1==\"DATABASE_URL\"{sub(/^[^=]*=/,\"\"); print; exit}" .env | tr -d "\r\"'\''")"
  DB_NO_PROTO="${DB_URL#*://}"; DB_CREDS="${DB_NO_PROTO%%@*}"; DB_HOST_PATH="${DB_NO_PROTO#*@}"; DB_USER="${DB_CREDS%%:*}"; DB_PASS="${DB_CREDS#*:}"; DB_NAME="${DB_HOST_PATH#*/}"; DB_NAME="${DB_NAME%%\?*}"
  EXP="$(python3 -c '\''import json; print(len(json.load(open("drizzle/meta/_journal.json"))["entries"]))'\'')" && APP="$(docker exec -e PGPASSWORD="$DB_PASS" postgresql-fafn-postgresql-1 psql -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT count(*) FROM drizzle.__drizzle_migrations")" && test "$APP" = "$EXP" || { echo "ABORT: migrations aplicadas ($APP) != journal ($EXP)" >&2; exit 1; }
  docker compose up -d --no-deps app
'
```

### 6. Verificações pós-deploy

```bash
# 1. Healthcheck local e público
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "curl -fsS http://127.0.0.1:3052/api/health && echo ''"
curl -fsS https://contasdecasa.rootflow.pro/api/health && echo ""

# 2. Rota /escanear (esperado 307 para /entrar quando não autenticado ou 200 autenticado)
curl -s -o /dev/null -w "escanear=%{http_code}\n" https://contasdecasa.rootflow.pro/escanear

# 3. Somente NOMES das variáveis de ambiente no container (nunca valores)
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "docker exec contasdecasa-app printenv | cut -d= -f1 | sort | grep -E '^(APP_|DATABASE_URL|BETTER_AUTH_|OCR_)'"

# 4. Alcance da API indra-ocr (no Oracle) a partir do container no Hostinger
bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' \
  "docker exec contasdecasa-app wget -qO- https://ocr.rootflow.pro/health && echo ''"

# 5. Garantir que menuaux continua saudável (HTTP 200)
curl -s -o /dev/null -w "menuaux=%{http_code}\n" https://menuaux.com.br/api/health
```

---

## Rollback em Caso de Falha

- **Antes do `up`:** se o build ou `migrate` falhar antes de subir o novo `app`, o container anterior permanece ativo.
- **Após o `up` (reverter para imagem anterior salva):**
  ```bash
  bash '/home/jefferson/Documentos/Servidores/servidor/Servidor Hostinger/hostinger.sh' '
    set -euo pipefail
    cd /DATA/Documents/projetos/contasdecasa
    docker tag contasdecasa-app:pre-release contasdecasa-app:0.1.0
    docker compose up -d --no-deps --no-build --force-recreate app
  '
  ```
- **Restauração de banco (se migration incompatível):** restaurar o dump `.sql` gerado no Passo 1 no `postgresql-fafn-postgresql-1` (nunca tocando no schema `menuaux`).

---

## Gerenciamento do QA Local

Para testar antes do deploy com banco descartável:

- **Subir QA**:
  1. Postgres temporário em `/tmp/cc-pg-qa-data` na porta `55433`:
     ```bash
     /home/jefferson/bin/initdb -D /tmp/cc-pg-qa-data -U postgres -A trust
     /home/jefferson/bin/pg_ctl -D /tmp/cc-pg-qa-data -o "-p 55433 -k /tmp" -l /tmp/cc-pg-qa.log start
     DATABASE_URL="postgres://postgres@localhost:55433/postgres" pnpm db:migrate
     DATABASE_URL="postgres://postgres@localhost:55433/postgres" BETTER_AUTH_URL="http://localhost:3100" APP_URL="http://localhost:3100" pnpm db:seed
     ```
  2. Next Dev em `http://localhost:3100`:
     ```bash
     rm -rf .next
     setsid env DATABASE_URL="postgres://postgres@localhost:55433/postgres" BETTER_AUTH_URL="http://localhost:3100" APP_URL="http://localhost:3100" PORT=3100 pnpm next dev -p 3100 </dev/null >/tmp/cc-next-qa.log 2>&1 &
     ```
- **Derrubar QA**:
  1. Identificar e encerrar por PID Next Dev e Postgres (portas `3100` e `55433`).
  2. Parar Postgres: `/home/jefferson/bin/pg_ctl -D /tmp/cc-pg-qa-data stop`.
  3. Limpar `/tmp/cc-pg-qa-data`, `/tmp/cc-pg-qa.log`, `/tmp/cc-next-qa.log`.
