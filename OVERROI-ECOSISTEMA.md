# Plugando o OverB2B no Ecossistema OverRoi

O **OverB2B** já nasce preparado como aplicativo de primeira classe do ecossistema **OverRoi**:

- **SDK oficial vendado:** `@overroi/id-sdk@0.7.5` em `vendor/overroi-id-sdk-0.7.5.tgz` (sem modificação local).
- **Roteamento central de IA via Cofre do OverRoi ID:** busca credenciais via `GET /api/v1/ai/keys` (cache em memória + fallback stale automático), chama OpenRouter (ou provedor configurado no Cofre) com `usage: { include: true }`, calcula o custo exato em micros de dólar (incluindo BYOK `upstream_inference_cost`), verifica saldo (`hasCredits` / `payerSub`) e registra o consumo real via `POST /api/v1/ai/charge` e na tabela local `ai_usage_logs`.
- **SSO OIDC completo (`PKCE S256`, `state`, `nonce`, `RS256` JWKS):** botão oficial `<OverRoiIdButton />`, vínculo seguro por `overroi_sub` (e-mail apenas quando `emailVerified === true`) e zero elevação automática por `overroi_admin`.
- **Back-Channel Logout 1.0:** `POST /api/auth/overroi/backchannel-logout` valida assinatura RS256, bloqueia replay de `jti` via tabela `overroi_logout_jtis` e revoga imediatamente sessões via `users.session_version`.
- **Bloqueio de conta (`account_status === 'blocked'`):** interrompe disparos de campanhas, fluxos visuais, warmup e triagem IMAP para organizações congeladas no OverRoi ID.
- **App Switcher do Ecossistema:** `<OverRoiAppSwitcher />` consumindo `/api/overroi/apps` (proxy server-side com cache de 5 min sobre `fetchOverRoiApps`).
- **Guarda SSRF + `/healthz`:** bloqueia IPs privados/loopback/metadata em webhooks de saída e expõe `/healthz` verificando PostgreSQL.

Todas as flags começam **desligadas** (`false` / `off` / `env`) para que o deploy suba sem quebrar enquanto o produto é cadastrado no OverRoi ID.

---

## Passo 1 — Cadastrar o produto `overb2b` no OverRoi ID

No banco do **OverRoi ID** (ou via tela **Admin › Produtos**):

```sql
insert into idsvc.products (slug, name, url, description)
values (
  'overb2b',
  'OverB2B',
  'https://b2b.overroi.app',
  'Cold email B2B, fluxos visuais de prospecção, warmup híbrido e Unibox IA'
)
on conflict (slug) do update
  set name = excluded.name,
      url = excluded.url,
      description = excluded.description;
```

*(Ajuste a URL `https://b2b.overroi.app` para o domínio real do OverB2B no Dokploy.)*

---

## Passo 2 — Criar o Client OIDC + API no OverRoi ID

No repositório `overroi-id`, crie o client do OverB2B com a callback exata e a URI de back-channel logout:

```bash
npm run client:create -- \
  --name "OverB2B" \
  --product overb2b \
  --redirect-uri "https://b2b.overroi.app/api/auth/overroi/callback" \
  --backchannel-logout-uri "https://b2b.overroi.app/api/auth/overroi/backchannel-logout"
```

Guarde o `OVERROI_ID_CLIENT_ID` e o `OVERROI_ID_CLIENT_SECRET` gerados (somente no servidor do Dokploy — nunca em `NEXT_PUBLIC_*`).

---

## Passo 3 — Ligar o Cofre de Chaves de IA (`openrouter`) no OverRoi ID

1. Acesse **OverRoi ID › Admin › Chaves de IA**.
2. Em **OpenRouter**, selecione o produto **`overb2b`** e clique para provisionar a chave dedicada do app (`overroi-overb2b`) com teto de gasto em US\$ (ou vincule a chave do provedor desejado).
3. Garanta que o client do OverB2B está **selado** no OverRoi ID (`AI_KEYS_ENABLED=true` no ID) para poder ler `GET /api/v1/ai/keys`.
4. *(Opcional)* No OverB2B, escolha os slugs de modelos OpenRouter por função via env:
   - `OVERB2B_AI_MODEL_FAST=google/gemini-2.5-flash-lite` *(triagem rápida da Unibox)*
   - `OVERB2B_AI_MODEL_COPY=google/gemini-2.5-flash` *(copywriter de fluxos e rascunhos de resposta)*

---

## Passo 4 — Ativar gradualmente no Dokploy

Configure as variáveis abaixo no serviço **Docker Compose** do OverB2B no Dokploy (o `docker-compose.yml` já injeta todas tanto no `web` quanto no `worker`):

```env
APP_URL=https://b2b.overroi.app
NEXT_PUBLIC_APP_URL=https://b2b.overroi.app

OVERROI_ID_URL=https://id.overroi.app
OVERROI_ID_CLIENT_ID=<seu-client-id>
OVERROI_ID_CLIENT_SECRET=<seu-client-secret>
OVERROI_ID_PRODUCT_SLUG=overb2b

# 1. Ative o Cofre de Chaves de IA primeiro e valide em Configurações
OVERB2B_OVERROI_AI_KEYS_SOURCE=id
OVERB2B_AI_PROVIDER=openrouter
OVERB2B_AI_MODEL_FAST=google/gemini-2.5-flash-lite
OVERB2B_AI_MODEL_COPY=google/gemini-2.5-flash

# 2. Ative o Login SSO OIDC + Back-Channel Logout + App Switcher
OVERB2B_OVERROI_ID_ENABLED=true
OVERB2B_OVERROI_BACKCHANNEL_LOGOUT_ENABLED=true
OVERB2B_OVERROI_APP_SWITCHER_ENABLED=true

# 3. Quando os planos/créditos do overb2b estiverem configurados no ID, ligue a cobrança real
OVERB2B_OVERROI_ENTITLEMENTS=on
```

---

## Checklist rápido de validação pós-deploy

1. `GET https://b2b.overroi.app/healthz` retorna `200 { "ok": true, "service": "overb2b", "database": "ok" }`.
2. Na tela `/login`, aparece o botão oficial **Continuar com OverRoi ID** acima do login local.
3. Após entrar via OverRoi ID, a barra superior exibe o seletor **Apps OverRoi** listando os apps públicos do catálogo.
4. Na tela **Configurações**, o card **OverRoi ID & Roteamento Central de IA** exibe **Cofre OverRoi ID** ativo, provedor `openrouter`, modelos configurados e contador de consumo dos últimos 30 dias.
5. Ao testar o Copywriter de IA no Estúdio de Fluxos ou gerar um rascunho na Unibox, o uso é contabilizado em `ai_usage_logs` e debitado nos créditos do OverRoi ID (quando `OVERB2B_OVERROI_ENTITLEMENTS=on`).
6. Ao encerrar a sessão pelo OverRoi ID, o Back-Channel Logout incrementa `users.session_version` e invalida a sessão no OverB2B imediatamente.
