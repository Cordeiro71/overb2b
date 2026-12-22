import { botCompanies, CatalogError, limitCatalog } from './company-catalog';
import {
  BotError,
  createBotApi,
  type BotClaims,
  type BotSpaceInfo,
  type BotTenant,
  type ConsumeApproval,
  type IdempotencyStore,
} from '@overroi/connect/bot';
import { connectKeys } from '@overroi/connect/target';
import { defineTool, type BotTool, type BotToolContext } from '@overroi/connect/tools';
import {
  draftUniboxReply,
  getOverRoiConfig,
  isEmailAddress,
  lookupMxProvider,
  query,
} from '@overb2b/core';
import { ensureDbReady } from './auth';
import { setAutomationStatus } from './automations';
import { removeClient } from './clients';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function postgresIdempotencyStore(): IdempotencyStore {
  return {
    async claim({ botSub, tenantId, tool, idempotencyKey, argsHash, nowMs }) {
      await ensureDbReady();
      const expiresAt = new Date(nowMs + IDEMPOTENCY_TTL_MS).toISOString();

      await query(
        `delete from bot_idempotency_keys
         where bot_sub = $1 and organization_id = $2 and tool = $3 and idempotency_key = $4
           and expires_at <= now()`,
        [botSub, tenantId, tool, idempotencyKey],
      );

      const inserted = await query<{ idempotency_key: string }>(
        `insert into bot_idempotency_keys (
           bot_sub, organization_id, tool, idempotency_key, args_hash, status, expires_at
         ) values ($1, $2, $3, $4, $5, 'in_progress', $6)
         on conflict (bot_sub, organization_id, tool, idempotency_key) do nothing
         returning idempotency_key`,
        [botSub, tenantId, tool, idempotencyKey, argsHash, expiresAt],
      );

      if (inserted.rows.length > 0) {
        return { state: 'fresh' };
      }

      const existing = await query<{
        args_hash: string;
        status: 'in_progress' | 'completed';
        status_code: number | null;
        response_body: string | null;
      }>(
        `select args_hash, status, status_code, response_body
         from bot_idempotency_keys
         where bot_sub = $1 and organization_id = $2 and tool = $3 and idempotency_key = $4
         limit 1`,
        [botSub, tenantId, tool, idempotencyKey],
      );

      const row = existing.rows[0];
      if (!row) return { state: 'busy' };
      if (row.args_hash !== argsHash) return { state: 'mismatch' };
      if (row.status === 'completed' && row.status_code !== null && row.response_body !== null) {
        return { state: 'replay', status: row.status_code, body: row.response_body };
      }
      return { state: 'busy' };
    },

    async complete({ botSub, tenantId, tool, idempotencyKey, status, body, nowMs }) {
      const expiresAt = new Date(nowMs + IDEMPOTENCY_TTL_MS).toISOString();
      await query(
        `update bot_idempotency_keys
         set status = 'completed', status_code = $5, response_body = $6, expires_at = $7, updated_at = now()
         where bot_sub = $1 and organization_id = $2 and tool = $3 and idempotency_key = $4`,
        [botSub, tenantId, tool, idempotencyKey, status, body, expiresAt],
      );
    },

    async release({ botSub, tenantId, tool, idempotencyKey }) {
      await query(
        `delete from bot_idempotency_keys
         where bot_sub = $1 and organization_id = $2 and tool = $3 and idempotency_key = $4
           and status = 'in_progress'`,
        [botSub, tenantId, tool, idempotencyKey],
      );
    },
  };
}

function postgresSingleUseStore(namespace: 'approval' | 'jti'): ConsumeApproval {
  return async (id: string, expiresAtMs: number): Promise<boolean> => {
    await ensureDbReady();
    const expiresAt = new Date(Math.max(expiresAtMs, Date.now() + 60_000)).toISOString();
    const res = await query<{ token_id: string }>(
      `insert into bot_single_use_tokens (namespace, token_id, expires_at)
       values ($1, $2, $3)
       on conflict (namespace, token_id) do nothing
       returning token_id`,
      [namespace, id, expiresAt],
    );
    await query(`delete from bot_single_use_tokens where expires_at < now()`).catch(() => {});
    return res.rows.length > 0;
  };
}

async function recordBotAudit(
  ctx: BotToolContext,
  toolName: string,
  risk: string,
  outcome: string,
): Promise<void> {
  try {
    await query(
      `insert into bot_audit_logs (
         organization_id, client_id, bot_sub, bot_name, actor_sub, client_sub, tool, risk, outcome
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        ctx.tenantId,
        ctx.spaceId && isDatabaseId(ctx.spaceId) ? ctx.spaceId : null,
        ctx.claims.act.sub,
        ctx.claims.act.name,
        ctx.claims.sub,
        ctx.claims.client_sub ?? null,
        toolName,
        risk,
        outcome,
      ],
    );
  } catch {
    // Best-effort local audit
  }
}

const ID_RE = /^[1-9][0-9]{0,17}$/;
function isDatabaseId(v: string | undefined | null): v is string {
  return Boolean(v && ID_RE.test(v));
}

function capRole(
  localRole: 'owner' | 'admin' | 'member',
  relation: 'self' | 'team' | 'agency' | undefined,
): string {
  // The relation in the token never gives more than the person has here.
  if (localRole === 'member' || relation === 'team') return 'member';
  if (relation === 'agency') return 'agency';
  return localRole;
}

/** Who pays for the organization sees all of it. Who pays for one client only sees that client. `null` is all. */
async function visibleClients(organizationId: string, clientSub: string): Promise<string[] | null> {
  const { rows } = await query<{ owner: boolean; ids: string[] }>(
    `select coalesce(owner_overroi_sub=$2,false) owner,
       array(select id::text from clients where organization_id=$1 and payer_overroi_sub=$2) ids
     from organizations where id=$1`,
    [organizationId, clientSub],
  );
  return rows[0]?.owner ? null : (rows[0]?.ids ?? []);
}

/** The clients a tool may touch: the ones the token sees, narrowed by the chosen space. */
async function scope(ctx: BotToolContext): Promise<string[] | null> {
  const allowed = await visibleClients(ctx.tenantId, (ctx.claims.client_sub ?? '').trim());
  const space = ctx.spaceId && ctx.spaceId !== 'default' ? ctx.spaceId : null;
  if (!space) return allowed;
  return !allowed || allowed.includes(space) ? [space] : [];
}

function requireBotAdmin(ctx: BotToolContext) {
  if (ctx.role === 'member')
    throw new BotError('forbidden', { message: 'Esta ação exige acesso de administrador.' });
}

/**
 * Resolves the OverB2B organization (`tenantId`) and verifies that:
 * 1. `claims.client_sub` maps to an organization owner (or client payer).
 * 2. `claims.sub` (responsible human) already exists in `users` with `overroi_sub = claims.sub`
 *    and belongs to that organization (never creates users during a bot call!).
 * 3. If `spaceId` is supplied, it MUST belong to that same organization (else `404 not_found`).
 */
async function resolveTenant(
  claims: BotClaims,
  spaceId: string | undefined,
): Promise<BotTenant | null> {
  await ensureDbReady();
  const clientSub = claims.client_sub?.trim();
  const actorSub = claims.sub?.trim();
  if (!clientSub || !actorSub) return null;

  // The person must already exist in the organization the token talks about.
  const { rows } = await query<{ id: string; role: 'owner' | 'admin' | 'member' }>(
    `select o.id,u.role from organizations o
     join users u on u.organization_id=o.id and u.overroi_sub=$2 and u.is_active
     where o.owner_overroi_sub=$1
       or exists(select 1 from clients c where c.organization_id=o.id and c.payer_overroi_sub=$1)
     order by coalesce(o.owner_overroi_sub=$1,false) desc, o.created_at limit 1`,
    [clientSub, actorSub],
  );
  const member = rows[0];
  if (!member) return null;
  const orgId = member.id;

  if (spaceId && spaceId !== 'default') {
    if (!isDatabaseId(spaceId)) {
      throw new BotError('not_found');
    }
    const allowed = await visibleClients(orgId, clientSub);
    const found = await query('select 1 from clients where id=$1 and organization_id=$2', [spaceId, orgId]);
    if (!found.rowCount || (allowed && !allowed.includes(spaceId))) throw new BotError('not_found');
  }

  return {
    tenantId: orgId,
    role: capRole(member.role, claims.actor_relation),
  };
}

async function listSpaces(claims: BotClaims, tenant: BotTenant): Promise<BotSpaceInfo[]> {
  await ensureDbReady();
  const res = await query<{ id: string; name: string }>(
    `select id, name from clients
     where organization_id = $1 and status <> 'archived' and ($2::bigint[] is null or id = any($2))
     order by created_at asc`,
    [tenant.tenantId, await visibleClients(tenant.tenantId, (claims.client_sub ?? '').trim())],
  );
  if (res.rows.length === 0) {
    return [{ id: 'default', name: 'Espaço Principal', role: tenant.role }];
  }
  return res.rows.map((c) => ({ id: c.id, name: c.name, role: tenant.role }));
}

async function resolveDefaultClientId(ctx: BotToolContext): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `select id from clients where organization_id=$1 and status='active' and ($2::bigint[] is null or id=any($2))
     order by created_at asc limit 2`,
    [ctx.tenantId, await scope(ctx)],
  );
  if (rows.length > 1)
    throw new BotError('refused', { message: 'Selecione o cliente antes de criar o contato.' });
  if (!rows[0]) {
    if (ctx.spaceId && ctx.spaceId !== 'default')
      throw new BotError('refused', { message: 'Este cliente está arquivado ou não existe.' });
    throw new BotError('refused', { message: 'Crie pelo menos um cliente antes de usar esta ação.' });
  }
  return rows[0].id;
}

const OVERB2B_BOT_TOOLS: readonly BotTool[] = [
  // ======================== CLIENTS ========================
  defineTool({
    name: 'clients_list',
    title: 'Listar clientes',
    description: 'Lista os clientes (espaços B2B) pertencentes à organização do token.',
    area: 'clients',
    scope: 'overb2b:clients:read',
    risk: 'read',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    async execute(ctx) {
      const limit = Number(ctx.args.limit || 50);
      const res = await query(
        `select id, name, company_domain, industry, icp_profile, status, created_at
         from clients
         where organization_id = $1 and ($3::bigint[] is null or id = any($3))
         order by created_at desc
         limit $2`,
        [ctx.tenantId, limit, await scope(ctx)],
      );
      await recordBotAudit(ctx, 'clients_list', 'read', 'ok');
      return { clients: res.rows };
    },
  }),

  defineTool({
    name: 'clients_get',
    title: 'Obter cliente',
    description: 'Retorna os detalhes de um cliente específico da organização.',
    area: 'clients',
    scope: 'overb2b:clients:read',
    risk: 'read',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', maxLength: 18, pattern: ID_RE.source },
      },
    },
    async execute(ctx) {
      const id = String(ctx.args.id);
      const res = await query(
        `select id, name, company_domain, industry, icp_profile, status, notes, created_at
         from clients
         where id = $1 and organization_id = $2 and ($3::bigint[] is null or id = any($3))
         limit 1`,
        [id, ctx.tenantId, await scope(ctx)],
      );
      if (!res.rows[0]) throw new BotError('not_found');
      await recordBotAudit(ctx, 'clients_get', 'read', 'ok');
      return { client: res.rows[0] };
    },
  }),

  defineTool({
    name: 'clients_create',
    title: 'Criar cliente',
    description: 'Cria um novo espaço de cliente B2B dentro da organização.',
    area: 'clients',
    scope: 'overb2b:clients:write',
    risk: 'write',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 140 },
        company_domain: { type: 'string', maxLength: 200 },
        industry: { type: 'string', maxLength: 120 },
        icp_profile: { type: 'string', enum: ['google', 'microsoft', 'brazil_smb', 'mixed'] },
      },
    },
    async execute(ctx) {
      requireBotAdmin(ctx);
      if ((await scope(ctx)) !== null)
        throw new BotError('forbidden', { message: 'Só quem administra a organização cria clientes.' });
      const res = await query(
        `insert into clients (organization_id, name, company_domain, industry, icp_profile)
         values ($1, $2, $3, $4, $5)
         returning id, name, company_domain, industry, icp_profile, status, created_at`,
        [
          ctx.tenantId,
          String(ctx.args.name).trim(),
          ctx.args.company_domain ? String(ctx.args.company_domain).trim() : null,
          ctx.args.industry ? String(ctx.args.industry).trim() : null,
          (ctx.args.icp_profile as string) || 'mixed',
        ],
      );
      await recordBotAudit(ctx, 'clients_create', 'write', 'ok');
      return { id: res.rows[0].id, client: res.rows[0] };
    },
  }),

  defineTool({
    name: 'clients_delete',
    title: 'Excluir cliente',
    description:
      'Exclui um cliente vazio. Um cliente com contatos, conversas ou campanhas é arquivado e os envios param. Exige confirmação humana.',
    area: 'clients',
    scope: 'overb2b:clients:write',
    risk: 'destructive',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', maxLength: 18, pattern: ID_RE.source },
      },
    },
    async execute(ctx) {
      requireBotAdmin(ctx);
      const id = String(ctx.args.id);
      const clients = await scope(ctx);
      const removed =
        !clients || clients.includes(id) ? await removeClient(ctx.tenantId, id) : null;
      if (!removed) throw new BotError('not_found');
      await recordBotAudit(ctx, 'clients_delete', 'destructive', 'ok');
      return { ...removed, id };
    },
  }),

  // ======================== MAILBOXES (ZERO SECRETS!) ========================
  defineTool({
    name: 'mailboxes_list',
    title: 'Listar caixas de envio',
    description: 'Lista caixas de e-mail, saúde DNS, warmup e limites diários. Nunca retorna senhas ou credenciais SMTP/IMAP.',
    area: 'mailboxes',
    scope: 'overb2b:mailboxes:read',
    risk: 'read',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', enum: ['warming', 'ready', 'active', 'paused_bounce', 'error'] },
      },
    },
    async execute(ctx) {
      const clients = await scope(ctx);
      const status = ctx.args.status ? String(ctx.args.status) : null;
      const res = await query(
        `select id, client_id, email, display_name, domain, mx_group, status,
                daily_limit, sent_today, sent_total, bounce_rate, dns_score, warmup_enabled, warmup_score
         from mailboxes
         where organization_id = $1 and archived_at is null
           and ($2::bigint[] is null or client_id = any($2))
           and ($3::text is null or status = $3)
         order by created_at desc
         limit 100`,
        [ctx.tenantId, clients, status],
      );
      await recordBotAudit(ctx, 'mailboxes_list', 'read', 'ok');
      return { mailboxes: res.rows };
    },
  }),

  // ======================== LEADS ========================
  defineTool({
    name: 'leads_companies',
    title: 'Buscar empresas por cidade',
    description: 'Empresas ativas da Receita Federal por cidade ou código IBGE. Filtre por nome, setor, CNAE, porte, abertura ou área H3. Use limit 0 para totais ou points para locais no mapa.',
    area: 'leads',
    scope: 'overb2b:leads:read',
    risk: 'read',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['place'],
      properties: {
        place: { type: 'string', minLength: 2, maxLength: 80 },
        sector: { type: 'string', maxLength: 100 },
        name: { type: 'string', minLength: 2, maxLength: 60 },
        opened_within_months: { type: 'integer', minimum: 1, maximum: 120 },
        mei: { type: 'boolean' },
        porte: { type: 'string', maxLength: 60 },
        abertura_de: { type: 'string', maxLength: 10 },
        abertura_ate: { type: 'string', maxLength: 10 },
        points: { type: 'boolean' },
        min_lat: { type: 'number', minimum: -90, maximum: 90 },
        max_lat: { type: 'number', minimum: -90, maximum: 90 },
        min_lon: { type: 'number', minimum: -180, maximum: 180 },
        max_lon: { type: 'number', minimum: -180, maximum: 180 },
        h3_r7: { type: 'string', maxLength: 2000 },
        h3_r8: { type: 'string', maxLength: 2000 },
        metodo_geo: { type: 'string', maxLength: 30 },
        incluir_sede: { type: 'boolean' },
        pagina: { type: 'integer', minimum: 1, maximum: 1000 },
        ordem: { type: 'string', enum: ['nome', 'recentes'] },
        limit: { type: 'integer', minimum: 0, maximum: 50 },
      },
    },
    async execute(ctx) {
      const result = await limitCatalog(ctx.tenantId, 'bot:' + ctx.tenantId)
        .then(() => botCompanies(ctx.args))
        .catch((e) => {
          if (e instanceof CatalogError) throw new BotError('refused', { message: e.message });
          throw e;
        });
      await recordBotAudit(ctx, 'leads_companies', 'read', 'ok');
      return result;
    },
  }),

  defineTool({
    name: 'leads_list',
    title: 'Listar leads',
    description: 'Lista leads B2B da organização (ou do cliente selecionado em space_id), com provedor MX e status.',
    area: 'leads',
    scope: 'overb2b:leads:read',
    risk: 'read',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', enum: ['active', 'replied', 'bounced', 'unsubscribed'] },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    async execute(ctx) {
      const clients = await scope(ctx);
      const status = ctx.args.status ? String(ctx.args.status) : null;
      const limit = Number(ctx.args.limit || 50);
      const res = await query(
        `select id, client_id, email, first_name, last_name, company, role_title, mx_provider, validation_status, status, created_at
         from leads
         where organization_id = $1
           and ($2::bigint[] is null or client_id = any($2))
           and ($3::text is null or status = $3)
         order by created_at desc
         limit $4`,
        [ctx.tenantId, clients, status, limit],
      );
      await recordBotAudit(ctx, 'leads_list', 'read', 'ok');
      return { leads: res.rows };
    },
  }),

  defineTool({
    name: 'leads_create',
    title: 'Criar lead B2B',
    description: 'Adiciona um lead B2B ao cliente e classifica automaticamente o provedor MX do domínio.',
    area: 'leads',
    scope: 'overb2b:leads:write',
    risk: 'write',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['email'],
      properties: {
        email: { type: 'string', format: 'email', maxLength: 200 },
        first_name: { type: 'string', maxLength: 100 },
        last_name: { type: 'string', maxLength: 100 },
        company: { type: 'string', maxLength: 160 },
        role_title: { type: 'string', maxLength: 120 },
      },
    },
    async execute(ctx) {
      const targetClientId = await resolveDefaultClientId(ctx);
      const email = String(ctx.args.email).trim().toLowerCase();
      if (!isEmailAddress(email)) throw new BotError('refused', { message: 'Confira o endereço de e-mail.' });
      const blocked = await query(
        `select 1 from suppression_list where organization_id=$1 and (client_id is null or client_id=$2) and lower(email)=$3`,
        [ctx.tenantId, targetClientId, email],
      );
      if (blocked.rowCount)
        throw new BotError('refused', { message: 'Endereço bloqueado para este cliente.' });
      const mxRes = await lookupMxProvider(email).catch(() => ({ provider: 'unknown' as const }));
      const mxProvider = mxRes.provider;

      const res = await query(
        `insert into leads (organization_id, client_id, email, first_name, last_name, company, role_title, mx_provider, validation_status, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', 'active')
         on conflict (organization_id, client_id, lower(email))
         do update set
           first_name = coalesce(excluded.first_name, leads.first_name),
           last_name = coalesce(excluded.last_name, leads.last_name),
           company = coalesce(excluded.company, leads.company),
           role_title = coalesce(excluded.role_title, leads.role_title),
           mx_provider = case when excluded.mx_provider <> 'unknown' then excluded.mx_provider else leads.mx_provider end,
           updated_at = now()
         returning id, email, first_name, company, mx_provider, status`,
        [
          ctx.tenantId,
          targetClientId,
          email,
          ctx.args.first_name ? String(ctx.args.first_name).trim() : null,
          ctx.args.last_name ? String(ctx.args.last_name).trim() : null,
          ctx.args.company ? String(ctx.args.company).trim() : null,
          ctx.args.role_title ? String(ctx.args.role_title).trim() : null,
          mxProvider,
        ],
      );
      await recordBotAudit(ctx, 'leads_create', 'write', 'ok');
      return { lead: res.rows[0] };
    },
  }),

  // ======================== CAMPAIGNS ========================
  defineTool({
    name: 'campaigns_list',
    title: 'Listar campanhas',
    description: 'Lista campanhas rápidas de cold email da organização.',
    area: 'campaigns',
    scope: 'overb2b:campaigns:read',
    risk: 'read',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', enum: ['draft', 'active', 'paused', 'completed'] },
      },
    },
    async execute(ctx) {
      const clients = await scope(ctx);
      const status = ctx.args.status ? String(ctx.args.status) : null;
      const res = await query(
        `select id, client_id, name, status, mx_routing_enabled, plain_text_only, created_at
         from campaigns
         where organization_id = $1
           and ($2::bigint[] is null or client_id = any($2))
           and ($3::text is null or status = $3)
         order by created_at desc
         limit 100`,
        [ctx.tenantId, clients, status],
      );
      await recordBotAudit(ctx, 'campaigns_list', 'read', 'ok');
      return { campaigns: res.rows };
    },
  }),

  defineTool({
    name: 'campaigns_set_status',
    title: 'Alterar status de campanha',
    description: 'Ativa ou pausa uma campanha de disparo externo de e-mails.',
    area: 'campaigns',
    scope: 'overb2b:campaigns:write',
    risk: 'outbound',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'status'],
      properties: {
        id: { type: 'string', maxLength: 18, pattern: ID_RE.source },
        status: { type: 'string', enum: ['active', 'paused'] },
      },
    },
    async execute(ctx) {
      requireBotAdmin(ctx);
      // The first activation shows the audience, the senders and the text to a person in the app.
      const res = await query(
        `update campaigns c set status = $3, updated_at = now()
         where id = $1 and organization_id = $2 and ($4::bigint[] is null or client_id = any($4))
           and case when $3 = 'paused' then status = 'active'
             else status = 'paused' and exists(select 1 from outreach_dispatches d
               join campaign_leads cl on cl.id = d.campaign_lead_id where cl.campaign_id = c.id) end
         returning id, name, status`,
        [String(ctx.args.id), ctx.tenantId, String(ctx.args.status), await scope(ctx)],
      );
      if (!res.rows[0]) {
        const found = await query<{ id: string; name: string; status: string }>(
          `select id, name, status from campaigns
           where id = $1 and organization_id = $2 and ($3::bigint[] is null or client_id = any($3))`,
          [String(ctx.args.id), ctx.tenantId, await scope(ctx)],
        );
        if (!found.rows[0]) throw new BotError('not_found');
        if (found.rows[0].status !== ctx.args.status)
          throw new BotError('refused', {
            message:
              ctx.args.status === 'active'
                ? 'Só é possível retomar uma campanha pausada que já enviou. A primeira ativação é feita no OverB2B.'
                : 'Só é possível pausar uma campanha ativa.',
          });
        return { campaign: found.rows[0] };
      }
      await recordBotAudit(ctx, 'campaigns_set_status', 'outbound', 'ok');
      return { campaign: res.rows[0] };
    },
  }),

  // ======================== AUTOMATIONS (VISUAL FLOWS) ========================
  defineTool({
    name: 'automations_list',
    title: 'Listar fluxos visuais',
    description: 'Lista fluxos de automação visual de prospecção B2B.',
    area: 'automations',
    scope: 'overb2b:automations:read',
    risk: 'read',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', enum: ['draft', 'active', 'paused'] },
      },
    },
    async execute(ctx) {
      const clients = await scope(ctx);
      const status = ctx.args.status ? String(ctx.args.status) : null;
      const res = await query(
        `select id, client_id, name, status, entered_count as enrolled_count, completed_count, goal_count, created_at
         from automations
         where organization_id = $1
           and ($2::bigint[] is null or client_id = any($2))
           and ($3::text is null or status = $3)
         order by updated_at desc
         limit 100`,
        [ctx.tenantId, clients, status],
      );
      await recordBotAudit(ctx, 'automations_list', 'read', 'ok');
      return { automations: res.rows };
    },
  }),

  defineTool({
    name: 'automations_set_status',
    title: 'Ativar ou pausar fluxo visual',
    description: 'Publica ou pausa um fluxo visual de cadência B2B (impacta envios externos).',
    area: 'automations',
    scope: 'overb2b:automations:write',
    risk: 'outbound',
    idempotent: true,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'status'],
      properties: {
        id: { type: 'string', maxLength: 18, pattern: ID_RE.source },
        status: { type: 'string', enum: ['active', 'paused'] },
      },
    },
    async execute(ctx) {
      requireBotAdmin(ctx);
      const result = await setAutomationStatus(
        ctx.tenantId,
        String(ctx.args.id),
        ctx.args.status === 'active' ? 'active' : 'paused',
        await scope(ctx),
      );
      if ('error' in result) {
        if (result.status === 404) throw new BotError('not_found');
        throw new BotError('refused', { message: result.error });
      }
      await recordBotAudit(ctx, 'automations_set_status', 'outbound', 'ok');
      return result;
    },
  }),

  // ======================== UNIBOX ========================
  defineTool({
    name: 'unibox_threads_list',
    title: 'Listar conversas da Unibox',
    description: 'Lista threads recebidas na Unibox com classificação de intenção da IA.',
    area: 'unibox',
    scope: 'overb2b:unibox:read',
    risk: 'read',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        category: {
          type: 'string',
          enum: ['interested', 'info_requested', 'ooo', 'not_interested', 'unsubscribe', 'bounce', 'unclassified'],
        },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
    async execute(ctx) {
      const clients = await scope(ctx);
      const category = ctx.args.category ? String(ctx.args.category) : null;
      const limit = Number(ctx.args.limit || 25);
      const res = await query(
        `select id, client_id, contact_email, contact_name, subject, ai_category, ai_confidence, ai_summary, is_unread, last_message_at
         from threads
         where organization_id = $1
           and ($2::bigint[] is null or client_id = any($2))
           and ($3::text is null or ai_category = $3)
         order by last_message_at desc
         limit $4`,
        [ctx.tenantId, clients, category, limit],
      );
      await recordBotAudit(ctx, 'unibox_threads_list', 'read', 'ok');
      return { threads: res.rows };
    },
  }),

  defineTool({
    name: 'unibox_draft_reply',
    title: 'Gerar rascunho de resposta IA',
    description: 'Gera e salva um rascunho de resposta via roteamento de IA do OverRoi ID sem enviar o e-mail.',
    area: 'unibox',
    scope: 'overb2b:unibox:write',
    risk: 'write',
    cost: 'ai_credits',
    idempotent: false,
    space: 'none',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['thread_id'],
      properties: {
        thread_id: { type: 'string', maxLength: 18, pattern: ID_RE.source },
        instruction: { type: 'string', maxLength: 400 },
      },
    },
    async execute(ctx) {
      const threadId = String(ctx.args.thread_id);
      const tRes = await query<{
        id: string;
        client_id: string | null;
        contact_name: string | null;
        lead_company: string | null;
        payer: string | null;
      }>(
        `select t.id, t.client_id, t.contact_name, l.company as lead_company,
           coalesce(c.payer_overroi_sub, o.owner_overroi_sub) as payer
         from threads t
         join organizations o on o.id=t.organization_id
         left join clients c on c.id=t.client_id
         left join leads l on l.id=t.lead_id and l.client_id=t.client_id and l.organization_id=t.organization_id
         where t.id=$1 and t.organization_id=$2 and ($3::bigint[] is null or t.client_id=any($3))
           and t.ai_category not in ('unsubscribe','bounce')
         limit 1`,
        [threadId, ctx.tenantId, await scope(ctx)],
      );
      const thread = tRes.rows[0];
      if (!thread) throw new BotError('not_found');

      const mRes = await query<{ direction: 'inbound' | 'outbound'; body_text: string }>(
        `select direction, body_text from conversation_messages where thread_id = $1 order by sent_at asc`,
        [threadId],
      );

      const result = await draftUniboxReply({
        threadHistory: mRes.rows.map((m) => ({
          direction: m.direction,
          bodyText: m.body_text,
        })),
        leadName: thread.contact_name,
        company: thread.lead_company,
        instruction: ctx.args.instruction ? String(ctx.args.instruction) : undefined,
        context: {
          organizationId: ctx.tenantId,
          clientId: thread.client_id,
          // The same rule of the app: the client pays when it has its own account, otherwise the organization.
          payerSub: thread.payer ?? ctx.claims.client_sub ?? ctx.claims.sub,
          actorSub: ctx.claims.sub,
        },
      });

      if (result.blocked) {
        throw new BotError('refused', {
          message: result.blockReason || 'Saldo de créditos de IA esgotado no OverRoi ID.',
        });
      }

      await query(
        `update threads set ai_suggested_reply = $2, updated_at = now() where id = $1`,
        [threadId, result.draft],
      );
      await recordBotAudit(ctx, 'unibox_draft_reply', 'write', 'ok');
      return { thread_id: threadId, draft: result.draft };
    },
  }),

  // ======================== STATS ========================
  defineTool({
    name: 'stats_overview',
    title: 'Resumo de métricas outbound',
    description: 'Retorna totais de envios, respostas, leads interessados, bounces e warmup nos últimos 30 dias.',
    area: 'stats',
    scope: 'overb2b:stats:read',
    risk: 'read',
    idempotent: true,
    space: 'optional',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    async execute(ctx) {
      const clients = await scope(ctx);
      const res = await query<{
        emails_sent: string;
        replies_received: string;
        interested_replies: string;
        bounces: string;
        warmup_sent: string;
      }>(
        `select
           coalesce(sum(emails_sent), 0)::text as emails_sent,
           coalesce(sum(replies_received), 0)::text as replies_received,
           coalesce(sum(interested_replies), 0)::text as interested_replies,
           coalesce(sum(bounces), 0)::text as bounces,
           coalesce(sum(warmup_sent), 0)::text as warmup_sent
         from daily_stats
         where organization_id = $1
           and ($2::bigint[] is null or client_id = any($2))
           and stat_date >= current_date - interval '30 days'`,
        [ctx.tenantId, clients],
      );
      const r = res.rows[0];
      await recordBotAudit(ctx, 'stats_overview', 'read', 'ok');
      return {
        period_days: 30,
        emails_sent: Number(r?.emails_sent || 0),
        replies_received: Number(r?.replies_received || 0),
        interested_replies: Number(r?.interested_replies || 0),
        bounces: Number(r?.bounces || 0),
        warmup_sent: Number(r?.warmup_sent || 0),
      };
    },
  }),
];

let cachedBotHandler: ((req: Request) => Promise<Response>) | null = null;

export function getOverB2BBotApiHandler(): (req: Request) => Promise<Response> {
  if (!cachedBotHandler) {
    cachedBotHandler = createBotApi({
      product: 'overb2b',
      enabled: () => process.env.OVERB2B_BOT_API_ENABLED === 'true',
      verify: {
        get issuer() {
          return getOverRoiConfig().idUrl;
        },
        get audience() {
          return getOverRoiConfig().appUrl;
        },
        clientIds: () => getOverRoiConfig().botApiClientIds,
        keys: (header, options) => connectKeys(getOverRoiConfig().idUrl)(header, options),
      },
      clientArea: true,
      resolveTenant,
      listSpaces,
      idempotency: postgresIdempotencyStore(),
      consumeApproval: postgresSingleUseStore('approval'),
      consumeJti: postgresSingleUseStore('jti'),
      tools: OVERB2B_BOT_TOOLS,
      onError: (err) => {
        console.error('[OverB2B Bot API]', err instanceof Error ? err.name : 'error');
      },
    });
  }
  return cachedBotHandler;
}
