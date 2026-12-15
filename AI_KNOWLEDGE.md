# OverB2B — Base de Conhecimento para IAs e OverAssist

> **Fonte da verdade técnica** derivada diretamente do código-fonte do **OverB2B** (`Cordeiro71/overb2b`), cobrindo painel Next.js (`apps/web`), motor de disparo/IMAP/warmup/automações (`apps/worker`), biblioteca compartilhada (`packages/core`), PostgreSQL 16 (4 migrations) e integrações do **Ecossistema OverRoi**.
> **Público-alvo:** **OverAssist** (overlay de ajuda contextual), agentes via **Roteador de Bots / MCP** (`/overroi/v1`), suporte e integrações.

---

## 1. Identidade no Ecossistema OverRoi

| Atributo | Valor |
|---|---|
| **Nome oficial** | **OverB2B** |
| **Slug / Product ID** | `overb2b` |
| **Cor da marca** | `#0369A1` (`RGB 3 105 161`) |
| **URL de produção** | `https://b2b.overroi.app` (`APP_URL`) |
| **Tipo de espaço** | `client` — Organização (`organizations`) multi-cliente com espaços isolados por cliente (`clients`) |
| **Papel no ecossistema** | Plataforma self-hosted de **prospecção outbound B2B**: envio de cold email em plain-text puro, estúdio visual de fluxos e cadências (`/automations`), MX Routing automático (Google → Google, Microsoft → Microsoft), warmup nativo/híbrido com resgate de spam via IMAP, auditoria DNS (SPF/DKIM/DMARC/MX), trava automática de bounce (2%) e Unibox com triagem e rascunhos de IA roteados pelo **OverRoi ID**. |
| **Sugestões** | `https://id.overroi.app/sugestoes?app=overb2b` |
| **Health check** | `GET /healthz` (verifica PostgreSQL) e `GET /api/health` (inclui status do `worker`) |

---

## 2. Telas e Rotas do Painel (`apps/web`)

| Rota | O que faz |
|---|---|
| `/login` | Entrada principal com botão oficial **Continuar com OverRoi ID** (`GET /api/auth/overroi`) e login local por e-mail/senha. |
| `/register` | Criação de conta via OverRoi ID ou organização local. |
| `/dashboard` | KPIs de disparos, taxa de resposta, leads interessados, saúde de caixas e volume diário (filtrável por cliente no seletor de Escopo). |
| `/automations` e `/automations/[id]` | **Estúdio Visual de Fluxos & Sequências** (React Flow em 3 colunas: paleta, canvas, inspetor lateral, validador ao vivo, aba de execuções `runs`, 4 templates B2B e Copywriter IA via OverRoi ID). |
| `/unibox` | Caixa unificada de respostas recebidas via IMAP com triagem automática de intenção (`interested`, `info_requested`, `ooo`, `not_interested`, `unsubscribe`, `bounce`), geração de rascunho IA e resposta preservando threading RFC 5322. |
| `/campaigns` e `/campaigns/new` | Campanhas lineares rápidas em etapas com Spintax, variáveis `{{first_name}}` e janela de envio. |
| `/leads` | Importação CSV (vírgula ou ponto-e-vírgula BR), detecção automática de MX por domínio, validação (DNS nativo / MillionVerifier / Reoon) e lista de supressão (`suppression_list`). |
| `/mailboxes` | Gestão de caixas SMTP/IMAP (credenciais cifradas em AES-256-GCM), auditoria DNS (SPF/DKIM/DMARC/MX nota 0–100), teste SMTP/IMAP e provisionamento via Zapmail/Maildoso. |
| `/warmup` | Central de aquecimento nativo cross-domain (ramp-up de 14 dias + resgate da pasta Spam) e ponte híbrida opcional Instantly API v2. |
| `/clients` | Gestão multi-cliente (agência/SaaS), perfil ICP, webhook HTTPS de leads quentes (com guarda SSRF) e vínculo de pagador OverRoi ID (`payer_overroi_sub`). |
| `/settings` | Painel **OverRoi ID & Roteamento Central de IA** (vínculo OIDC `/api/auth/overroi/link`, status do Cofre de Chaves de IA, consumo 30d, sincronização de Equipes e Agência), webhook padrão e chaves opcionais de infraestrutura de e-mail. |

---

## 3. Roteamento Central de IA (OverRoi ID)

- O OverB2B **não armazena chaves de IA** no banco nem aceita chaves de IA na tela Configurações.
- Todas as chamadas de IA (`triage` da Unibox, `draft` da Unibox e `copywriter` do Estúdio de Fluxos) passam por `runRoutedAiCompletion()` em `packages/core/src/overroi/ai-router.ts`:
  1. Verifica direitos/créditos (`getEntitlements` + `hasCredits` + `payerSub`) quando `OVERROI_ENTITLEMENTS=on`.
  2. Obtém a chave de provedor (`openrouter` por padrão) no **Cofre do OverRoi ID** (`GET /api/v1/ai/keys`) quando `OVERROI_AI_KEYS_SOURCE=id`, com cache + fallback stale + reserva `OPENROUTER_API_KEY` + fallback heurístico PT-BR.
  3. Envia `usage: { include: true }` ao OpenRouter, calcula `costUsdMicros` (incluindo `upstream_inference_cost` em BYOK), debita via `POST /api/v1/ai/charge` (com `idempotencyKey` e `actorSub`) e registra auditoria em `ai_usage_logs`.

---

## 4. Bot API / MCP (`/overroi/v1`)

Habilitada por `OVERB2B_BOT_API_ENABLED=true` e `OVERB2B_API_CLIENT_IDS=overroi-bots` usando `@overroi/connect@0.7.3` (`createBotApi`):

- **Descoberta:** `GET /overroi/v1/tools`, `GET /overroi/v1/spaces`.
- **Execução:** `POST /overroi/v1/tools/:name` com `Idempotency-Key` persistida por 24h em `bot_idempotency_keys` e consumo atômico único de `apr`/`jti` em `bot_single_use_tokens`.
- **Áreas e ferramentas:**
  - `clients`: `clients_list` (`read`), `clients_get` (`read`), `clients_create` (`write`), `clients_delete` (`destructive`).
  - `mailboxes`: `mailboxes_list` (`read`, **sem nunca retornar senhas/credenciais**).
  - `leads`: `leads_list` (`read`), `leads_create` (`write`).
  - `campaigns`: `campaigns_list` (`read`), `campaigns_set_status` (`outbound`).
  - `automations`: `automations_list` (`read`), `automations_set_status` (`outbound`).
  - `unibox`: `unibox_threads_list` (`read`), `unibox_draft_reply` (`write`, `cost: ai_credits`).
  - `stats`: `stats_overview` (`read`).
- **Proibições absolutas (`forbidden`):** senhas SMTP/IMAP (`credentials_enc`), chaves de API de provedores (`settings_enc`), segredos OIDC e exclusão de organização inteira nunca são expostos na Bot API.

---

## 5. Segurança e Isolamento

- Isolamento multi-tenant obrigatório por `organization_id` e escopo opcional por `client_id`.
- Credenciais SMTP/IMAP e chaves de infraestrutura cifradas em repouso com AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`).
- Back-Channel Logout 1.0 (`POST /api/auth/overroi/backchannel-logout`) com JWKS RS256, `jti` de uso único (`overroi_logout_jtis`) e invalidação imediata via `users.session_version`.
- Guarda SSRF real (`packages/core/src/security/ssrf.ts`) em todos os webhooks de saída (HTTPS obrigatório, resolução DNS, bloqueio de IPs privados, loopback, CGNAT, ULA e metadata).
- Contas congeladas (`organizations.overroi_account_status = 'blocked'`) têm campanhas, automações, warmup e IMAP sync interrompidos automaticamente nos workers.
