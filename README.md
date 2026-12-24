# OverB2B — Infraestrutura SaaS & Agência de Cold Email, Fluxos Visuais, Warmup e Unibox IA

**OverB2B** é um aplicativo nativo do **Ecossistema OverRoi**, 100% self-hosted (pronto para **Dokploy**), projetado para operar prospecção outbound B2B com entregabilidade padrão-ouro, isolamento multi-cliente sem taxa por subconta e governança centralizada de IA e identidade pelo **OverRoi ID**.

## Piloto comercial V2

Veja o que mudou na [revisão de entrega, acesso e desempenho](docs/revisao-2026-12.md). Consulte o [mapa de navegação e ativação de campanhas](docs/organizacao-v2.md), a [fundação](docs/fundacao-v2.md), a [recuperação dos últimos 90 dias](docs/recuperacao-v2.md) e o [guia de Radar, metas, resultados e conexões](docs/comercial-v2.md).

## Recursos incluídos

- **Integração Nativa ao Ecossistema OverRoi (`@overroi/id-sdk@0.7.7` + `@overroi/connect@0.7.3`):**
  - **Roteamento Central de IA via Cofre do OverRoi ID:** chaves de IA (`OpenRouter`, `OpenAI`, `DeepSeek`, etc.), tetos de gasto em dólar e créditos de IA são controlados 100% no **OverRoi ID › Admin › Chaves de IA** (`GET /api/v1/ai/keys` + cobrança real via `POST /api/v1/ai/charge`), com fallback de reserva e heurística local PT-BR.
  - **Login SSO OIDC + Back-Channel Logout + App Switcher:** botão oficial `<OverRoiIdButton />` com PKCE S256, revogação instantânea de sessão via JWKS e seletor de apps da família OverRoi.
  - Consulte o passo a passo completo em [`OVERROI-ECOSISTEMA.md`](./OVERROI-ECOSISTEMA.md).
- **Estúdio Visual de Fluxos & Sequências (`/automations`):**
  - Canvas interativo estilo OverMail em 3 colunas (Paleta + Canvas React Flow + Inspetor lateral + Validador ao vivo).
  - 4 templates B2B prontos, blocos de Envio Plain-Text, Esperar Tempo / Esperar Resposta, Condição (Respondeu / Categoria IA / MX / Campo do Lead), Split A/B, Webhook com proteção SSRF e Copywriter IA integrado.
- **Multi-tenant (SaaS & Agência):** organizações isoladas + múltiplos clientes (`clients`) no mesmo banco PostgreSQL 16 sem custo extra por subconta.
- **Motor de Disparo Humanizado (`apps/worker`):**
  - Fila durável em PostgreSQL com `FOR UPDATE SKIP LOCKED` + BullMQ/Redis.
  - Envio em **plain-text puro** (sem pixel de abertura/rastreamento), **Spintax aninhado** (`{Olá|Oi}`), variáveis `{{first_name|tudo bem}}`, **jitter aleatório** e **threading RFC 5322** preservado.
- **MX Routing Automático (ESP Matching):** detecta o registro DNS **MX** de cada lead no upload do CSV e roteia Google → Google e Microsoft → Microsoft.
- **Auditoria DNS & Trava de Bounce:** checagem real de **SPF, DKIM, DMARC e MX** com nota 0–100 + pausa automática da caixa com 3 devoluções ou mais e taxa a partir de 2% desde a última reativação.
- **Sincronização IMAP + Unibox com IA Roteada:**
  - Para sequências e acorda fluxos automaticamente quando o lead (ou alguém do mesmo domínio corporativo) responde. Respostas de colegas entram na mesma conversa.
  - Triagem e rascunhos em PT-BR roteados via OverRoi ID + alerta seguro via Webhook HTTPS para leads quentes.
- **Caixas contratadas no app:** criação de caixas Google no domínio do cliente, conexão, aquecimento e cancelamento automáticos. Os fornecedores ficam só em **Organização › Plataforma**, visível para quem administra o OverRoi ID.
- **Planos e limites pelo OverRoi ID:** caixas, validações, usuários e domínios vêm do plano da conta. Veja [docs/plataforma.md](docs/plataforma.md).

---

## Como rodar localmente (Docker)

1. Copie o arquivo de ambiente:
   ```bash
   cp .env.example .env
   ```
2. Suba a stack completa (com **Mailpit** em `http://localhost:8025` para testar disparos localmente sem enviar para fora):
   ```bash
   docker compose --profile dev up -d --build
   ```
3. *(Opcional)* Popule dados de demonstração (`admin@overb2b.com.br` / `OverB2B#2026`):
   ```bash
   docker compose exec worker node packages/core/dist/db/seed.js
   ```
4. Acesse **http://localhost:3000** (health check em `http://localhost:3000/healthz`).

---

## Deploy em 1 clique no Dokploy

1. Suba esta pasta `OverB2B` para um repositório Git (GitHub/GitLab/Gitea).
2. No **Dokploy**, crie um novo serviço do tipo **Docker Compose** apontando para `./docker-compose.yml`.
3. Na aba **Environment**, cole as variáveis do `.env.example` e troque obrigatoriamente:
   - `POSTGRES_PASSWORD` (senha forte)
   - `APP_SECRET` (string aleatória de 64 caracteres)
   - `CREDENTIALS_ENCRYPTION_KEY` (64 caracteres hex — gere com `openssl rand -hex 32`)
   - `APP_URL=https://b2b.overroi.app` e `NEXT_PUBLIC_APP_URL=https://b2b.overroi.app`
4. Para ligar o **OverRoi ID** (Cofre de IA, SSO OIDC, créditos e App Switcher), siga o guia [`OVERROI-ECOSISTEMA.md`](./OVERROI-ECOSISTEMA.md).
5. Na aba **Domains**, aponte seu domínio para o serviço **`web`** na porta **`3000`** com HTTPS ativado e clique em **Deploy**. As migrações SQL rodam automaticamente no boot.

---

## Desenvolvimento local sem Docker no Web/Worker

Suba apenas Postgres e Redis:
```bash
docker compose --profile dev up -d postgres redis mailpit
```
Em seguida rode em terminais separados:
```bash
npm run migrate
npm run seed
npm run dev:web
npm run dev:worker
```

## Cadastro de empresas

Consulte o [guia de instalação e uso](docs/empresas.md) para ativar **Empresas → Mapa**, comparar mercados, explorar mapas e levar a seleção para o Radar.
