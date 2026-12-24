# Plugando o OverB2B no Ecossistema OverRoi

O **OverB2B** é um aplicativo nativo de primeira classe do ecossistema **OverRoi**:

- **Pacotes oficiais vendados (hash conferido com `overroi-ecossistema/ecosystem/packages.json`):**
  - `@overroi/id-sdk@0.7.7` (`vendor/overroi-id-sdk-0.7.7.tgz`)
  - `@overroi/connect@0.7.3` (`vendor/overroi-connect-0.7.3.tgz`)
- **Login SSO OIDC + Cadastro + Vínculo:** botão oficial `<OverRoiIdButton />` renderizado via SSR em `/login`, `/register` e no fluxo de vínculo `/api/auth/overroi/link` em **Configurações**. Usa PKCE S256, `state`, `nonce`, JWKS RS256, vínculo estrito por `overroi_sub` e zero elevação via `overroi_admin`.
- **Roteamento Central de IA pelo Cofre do OverRoi ID:** lê `GET /api/v1/ai/keys` (cache em memória + fallback stale), chama OpenRouter / provedor do Cofre com `usage: { include: true }`, calcula custo exato em micros de dólar (incluindo BYOK `upstream_inference_cost`), verifica saldo (`hasCredits` / `payerSub`) e cobra via `POST /api/v1/ai/charge` gravando em `ai_usage_logs`.
- **Equipes & Agência OverRoi ID:** consome `GET /api/v1/team` e `GET /api/v1/agency/clients` para resolver o pagador (`payerSub`) e importar clientes da agência diretamente para `clients.payer_overroi_sub` (com `actorSub` do gerente nas cobranças de IA).
- **Back-Channel Logout 1.0:** `POST /api/auth/overroi/backchannel-logout` valida JWT RS256 via JWKS, bloqueia replay de `jti` (`overroi_logout_jtis`) e revoga sessões via `users.session_version`.
- **Bloqueio de conta (`account_status === 'blocked'`):** pausa automaticamente campanhas, fluxos visuais, warmup e IMAP sync para organizações congeladas no ID.
- **App Switcher + Sugestões + OverAssist:** seletor `<OverRoiAppSwitcher />`, link oficial **Sugestões** (`https://id.overroi.app/sugestoes?app=overb2b`), overlay **OverAssist** (`assist.overroi.app/overlay.js`) e base `AI_KNOWLEDGE.md`.
- **Bot API / MCP (`/overroi/v1`):** `GET /overroi/v1/tools`, `GET /overroi/v1/spaces` e `POST /overroi/v1/tools/:name` com `createBotApi`, idempotência 24h em PostgreSQL (`bot_idempotency_keys`), consumo único de `apr`/`jti` (`bot_single_use_tokens`) e zero segredos expostos.

---

## Passo 1 — Provisionar produto `overb2b` e plano padrão no OverRoi ID

No repositório `overroi-id`, rode o script idempotente já criado para o OverB2B:

```bash
DATABASE_URL="<url-do-id>" npm run overb2b:provision
```

*(Cria o produto `overb2b` em `idsvc.products`, o plano padrão `overb2b-inicial` com créditos mensais de IA e vincula `default_plan_id`.)*

---

## Passo 2 — Criar o Client OIDC selado no OverRoi ID

```bash
DATABASE_URL="<url-do-id>" \
SECRETS_KEY="<secrets-key-do-id>" \
npm run client:create -- \
  --id overb2b \
  --name "OverB2B" \
  --product overb2b \
  --redirect "https://b2b.overroi.app/api/auth/overroi/callback" \
  --out /fora-do-repo/overb2b.txt
```

Guarde `OVERROI_ID_CLIENT_ID` e `OVERROI_ID_CLIENT_SECRET` no Dokploy e apague o arquivo temporário `--out`.

---

## Passo 3 — Ligar o Cofre de Chaves de IA e Back-Channel Logout no OverRoi ID

1. Em **OverRoi ID › Admin › Chaves de IA**, provisione ou vincule a chave **OpenRouter** dedicada do produto **`overb2b`** (com teto de gasto em US\$).
2. No Dokploy do **OverRoi ID**, inclua o OverB2B em `BACKCHANNEL_LOGOUT_URIS`:
   ```json
   "overb2b": "https://b2b.overroi.app/api/auth/overroi/backchannel-logout"
   ```
3. *(Quando quiser ligar Bots / MCP)*:
   - No **OverRoi ID**: adicione `overb2b` em `BOTS_PRODUCTS` e `"overb2b":"https://b2b.overroi.app"` em `BOTS_AUDIENCES`.
   - No **Roteador (`overroi-gateway`)**: adicione `"overb2b":"https://b2b.overroi.app"` em `GATEWAY_PRODUCT_ORIGINS`.
   - No **OverB2B**: defina `OVERB2B_BOT_API_ENABLED=true` e `OVERB2B_API_CLIENT_IDS=overroi-bots`.

---

## Passo 4 — Variáveis no Dokploy do OverB2B

```env
APP_URL=https://b2b.overroi.app
NEXT_PUBLIC_APP_URL=https://b2b.overroi.app

OVERROI_ID_URL=https://id.overroi.app
OVERROI_ID_CLIENT_ID=overb2b
OVERROI_ID_CLIENT_SECRET=<client-secret-gerado>
OVERROI_ID_PRODUCT_SLUG=overb2b

OVERROI_ID_ENABLED=true
OVERROI_AI_KEYS_SOURCE=id
OVERROI_APP_SWITCHER_ENABLED=true
OVERROI_BACKCHANNEL_LOGOUT_ENABLED=true
OVERB2B_OVERROI_TEAM_ENABLED=true
OVERB2B_OVERROI_AGENCY_ENABLED=true
OVERASSIST_ENABLED=true

# Ligue para 'on' quando o plano overb2b-inicial estiver ativo no ID
OVERROI_ENTITLEMENTS=on

# Roteamento de modelos no OpenRouter
OVERB2B_AI_PROVIDER=openrouter
OVERB2B_AI_MODEL_FAST=google/gemini-2.5-flash-lite
OVERB2B_AI_MODEL_COPY=google/gemini-2.5-flash
```

---

## Checklist rápido de validação pós-deploy

1. `GET https://b2b.overroi.app/healthz` → `200 { "ok": true, "service": "overb2b", "database": "ok" }`.
2. `/login` e `/register` exibem o botão oficial **Continuar com OverRoi ID** acima do login local.
3. Após entrar via OverRoi ID, a barra superior exibe **Apps OverRoi**, a sidebar exibe **Sugestões**, e o overlay **OverAssist** carrega nas telas autenticadas.
4. Em **Configurações**, o card **OverRoi ID & Roteamento Central de IA** exibe **Cofre OverRoi ID** ativo, provedor `openrouter`, consumo 30d e botões de sincronização de **Equipe** e **Agência**.
