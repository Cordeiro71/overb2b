# OverB2B — Base de Conhecimento para IAs e OverAssist

> **Fonte da verdade técnica** derivada diretamente do código-fonte do **OverB2B** (`Cordeiro71/overb2b`), cobrindo painel Next.js (`apps/web`), motor de disparo/IMAP/warmup/automações (`apps/worker`), biblioteca compartilhada (`packages/core`), PostgreSQL 16 e integrações do **Ecossistema OverRoi**.
> **Público-alvo:** **OverAssist** (overlay de ajuda contextual), agentes via **Roteador de Bots / MCP** (`/overroi/v1`), suporte e integrações.

---

## Ajuda com os primeiros passos

Na tela Hoje, use **Ajuda → Primeiros passos**. É possível recolher o guia, dispensar em **Agora não** e voltar pelo mesmo menu. Ao mudar de cliente, confira a seleção. Cada cliente tem seu próprio rascunho. A equipe da mesma organização pode operar vários clientes.

- Dono ou administrador precisa de plano com caixas. Escolha o cliente, conecte uma caixa dedicada ou confira o envio e a leitura de uma caixa existente. Nunca peça senha no chat. Se a leitura falhar, confira o acesso IMAP com o provedor.
- O preparo de uma caixa nova leva 14 dias. A data é uma previsão. Enquanto o domínio é conferido, a pessoa pode preparar a mensagem. O exemplo da tela não é salvo.
- **Salvar e ver prévia** mantém a campanha em rascunho, sem contatos. O teste é texto simples, com **[Teste]** no assunto. Vai exclusivamente ao endereço verificado da própria pessoa. Uma tentativa a cada 24 horas, incluindo falhas, mesmo trocando de cliente. Sem cota comercial, IA ou rastreamento. Nunca diga que o teste chegou só porque o servidor aceitou.
- Em caso de dúvida use **Consultar envio**, procure por **[Teste]** e confira o spam. Só clique em **Chegou** depois de receber. O registro do teste expira em sete dias. O rascunho permanece. Abrir a campanha não a ativa.
- Um membro pode ver conversas e preparar um rascunho para revisão. Não pode conectar a caixa nem enviar o teste. Não há papel de leitor.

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
| `/register` | Criação de conta, somente pelo OverRoi ID. Plano e pagamento ficam nele. |
| `/dashboard` | KPIs de disparos, taxa de resposta, leads interessados, saúde de caixas e volume diário (filtrável por cliente no seletor de Escopo). |
| `/automations` e `/automations/[id]` | **Estúdio Visual de Fluxos & Sequências** (React Flow em 3 colunas: paleta, canvas, inspetor lateral, validador ao vivo, aba de execuções `runs`, 4 templates B2B e Copywriter IA via OverRoi ID). |
| `/unibox` | Caixa unificada de respostas recebidas via IMAP com triagem automática de intenção (`interested`, `info_requested`, `ooo`, `not_interested`, `unsubscribe`, `bounce`), geração de rascunho IA e resposta preservando threading RFC 5322. |
| `/campaigns` e `/campaigns/new` | Campanhas lineares rápidas em etapas com Spintax, variáveis `{{first_name}}` e janela de envio. |
| `/leads` | Importação CSV (vírgula ou ponto-e-vírgula BR), detecção automática de MX por domínio, validação dos endereços dentro do limite mensal da conta e lista de supressão (`suppression_list`). |
| `/mailboxes` | Caixas de envio. **Contratar caixas** (`/mailboxes/buy`) cria caixas Google no domínio do cliente e configura domínio, conexão e aquecimento. **Conectar a que já tenho** confere o plano, autentica o envio e abre a caixa de entrada em modo de leitura antes de salvar. Se o acesso falhar, oriente a corrigir no formulário. Nunca peça a senha no chat. Com o motor ativo, um domínio com menos de 90 pontos é conferido novamente até seis vezes, em intervalos crescentes. É possível conferir manualmente após corrigir os registros. A nota não garante entrega nem encerra o preparo da caixa. As caixas contratadas podem ser canceladas na lista, e a vaga volta no fim do mês pago. As entregues pela OverRoi são mantidas pelo suporte. |
| `/warmup` | Progresso do aquecimento de cada caixa: dia, mensagens do dia e parte que chegou à caixa de entrada em 14 dias. A caixa contratada é liberada depois de 14 dias com pelo menos 90% na caixa de entrada. |
| `/clients` | Gestão multi-cliente (agência/SaaS), perfil ICP, webhook HTTPS de leads quentes (com guarda SSRF) e vínculo de pagador OverRoi ID (`payer_overroi_sub`). |
| `/settings` | **Organização**: plano e uso dos limites, equipe e convites (no primeiro acesso, entre com o mesmo e-mail verificado no OverRoi ID e aceite a equipe indicada antes de continuar), vínculo com o OverRoi ID, uso e saldo de créditos de IA, sincronização de Equipes e Agência e webhook de leads interessados. |

---

## 3. Planos e limites

- O plano fica no **OverRoi ID** e define quantas caixas, validações por mês, usuários, domínios e créditos de IA a conta tem.
- Sem plano, a pessoa organiza clientes e contatos, mas não envia, não valida e não usa a IA.
- Ao bater um limite, o app explica e leva para os planos. Depois de mudar de plano, use **Atualizar** em Organização.

### Contratar caixas

1. Escolher o domínio. Use um domínio só para prospecção: o site e o e-mail que já usam esse domínio param.
2. Se ele estiver na Cloudflare, um token configura tudo. Em outro lugar, a pessoa troca os servidores DNS uma vez, em até 24 horas.
3. Informar os nomes das caixas, até 5 por domínio, e confirmar.
4. O app cria, conecta e aquece por 14 dias. Depois, cada caixa envia até 15 e-mails por dia.

Caixas Microsoft ainda não estão disponíveis.

## 4. Inteligência artificial

- A IA classifica as respostas, sugere retornos e escreve mensagens. O uso e o saldo de créditos aparecem em **Organização**.
- Plano e créditos são gerenciados no **OverRoi ID**. O OverB2B não pede nem guarda chaves de IA.
- Sem créditos ou com a IA indisponível, o app continua em modo básico, com regras próprias para classificar respostas.

> **Regra para quem responde clientes:** não informe quais fornecedores, modelos, custos ou serviços de terceiros o OverB2B utiliza. Para validação, caixas prontas e aquecimento, oriente a pessoa a falar com o suporte.

---

## 5. Bot API / MCP (`/overroi/v1`)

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

## 6. Segurança e Isolamento

- Isolamento multi-tenant obrigatório por `organization_id` e escopo opcional por `client_id`.
- Credenciais SMTP/IMAP e chaves de infraestrutura cifradas em repouso com AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`).
- Back-Channel Logout 1.0 (`POST /api/auth/overroi/backchannel-logout`) com JWKS RS256, `jti` de uso único (`overroi_logout_jtis`) e invalidação imediata via `users.session_version`.
- Guarda SSRF real (`packages/core/src/security/ssrf.ts`) em todos os webhooks de saída (HTTPS obrigatório, resolução DNS, bloqueio de IPs privados, loopback, CGNAT, ULA e metadata).
- Contas congeladas (`organizations.overroi_account_status = 'blocked'`) têm campanhas, automações, warmup e IMAP sync interrompidos automaticamente nos workers.
