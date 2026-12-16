import { z } from 'zod';
import {
  checkDomainDnsHealth,
  encryptJson,
  extractDomainFromEmail,
  mapMxProviderToGroup,
  query,
  syncMailboxToInstantlyWarmup,
  type MailboxCredentials,
} from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';
import { assertPublicMailHost } from '@/lib/mail-host';
import { getOrgSettings } from '@/lib/org-settings';

const createMailboxSchema = z.object({
  clientId: z.string().nullable().optional(),
  email: z.string().email('E-mail inválido'),
  displayName: z.string().min(1, 'Informe o nome de exibição'),
  provider: z.enum(['google', 'microsoft', 'maildoso', 'zapmail', 'smtp']).default('smtp'),
  smtpHost: z.string().min(2),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(587),
  smtpSecure: z.boolean().default(false),
  imapHost: z.string().min(2),
  imapPort: z.coerce.number().int().min(1).max(65535).default(993),
  imapSecure: z.boolean().default(true),
  username: z.string().min(1),
  password: z.string().min(1),
  dailyLimit: z.coerce.number().int().min(1).max(200).default(25),
  warmupEnabled: z.boolean().default(true),
  warmupMode: z.enum(['native', 'external', 'off']).default('native'),
  warmupDailyTarget: z.coerce.number().int().min(0).max(60).default(20),
  warmupRampPerDay: z.coerce.number().int().min(1).max(10).default(2),
  isSeedPool: z.boolean().default(false),
  skipWarmupLock: z.boolean().default(false),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');

    const params: unknown[] = [session.organizationId];
    let clientClause = '';
    if (clientId) {
      params.push(clientId);
      clientClause = `and m.client_id = $2`;
    }

    const res = await query(
      `select
         m.id, m.organization_id, m.client_id, c.name as client_name,
         m.email, m.domain, m.display_name, m.provider, m.mx_group,
         m.daily_limit, m.sent_today, m.sent_total, m.bounced_total, m.bounce_rate,
         m.status, m.warmup_enabled, m.warmup_mode, m.warmup_started_at,
         m.warmup_daily_target, m.warmup_ramp_per_day, m.warmup_sent_today, m.warmup_score,
         m.is_seed_pool, m.dns_health, m.dns_score, m.dns_checked_at,
         m.last_sent_at, m.last_synced_at, m.last_error, m.created_at,
         (select count(*)::int from outreach_dispatches d where d.mailbox_id=m.id and d.sent_at is null and d.uncertain_at is not null) unconfirmed
       from mailboxes m
       left join clients c on c.id = m.client_id
       where m.organization_id = $1 and m.archived_at is null ${clientClause}
       order by m.created_at desc`,
      params,
    );

    return Response.json({ mailboxes: res.rows, canManage: session.role !== 'member' });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const body = createMailboxSchema.parse(await req.json());
    if (
      body.clientId &&
      !(
        await query('select 1 from clients where id=$1 and organization_id=$2', [
          body.clientId,
          session.organizationId,
        ])
      ).rowCount
    )
      return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    const email = body.email.trim().toLowerCase();
    const domain = extractDomainFromEmail(email);
    await assertPublicMailHost(body.smtpHost, body.imapHost);
    if (
      (
        await query(
          'select 1 from mailboxes where organization_id=$1 and lower(email)=$2 and archived_at is null',
          [session.organizationId, email],
        )
      ).rowCount
    )
      return Response.json(
        { error: 'Esta caixa já está conectada. Use Editar para trocar a senha ou o cliente.' },
        { status: 409 },
      );

    // Run real DNS health check + MX detection automatically on creation
    const dnsReport = await checkDomainDnsHealth(domain);
    const detectedMxGroup =
      body.provider === 'google'
        ? 'google'
        : body.provider === 'microsoft'
          ? 'microsoft'
          : mapMxProviderToGroup(dnsReport.mx.provider);

    const credentials: MailboxCredentials = {
      smtpHost: body.smtpHost.trim(),
      smtpPort: body.smtpPort,
      smtpSecure: body.smtpSecure,
      imapHost: body.imapHost.trim(),
      imapPort: body.imapPort,
      imapSecure: body.imapSecure,
      username: body.username.trim(),
      password: body.password,
    };

    const enabled = body.warmupEnabled && body.warmupMode !== 'off';
    const initialStatus = body.skipWarmupLock || !enabled ? 'ready' : 'warming';

    const inserted = await query(
      `insert into mailboxes (
         organization_id, client_id, email, domain, display_name, provider, mx_group,
         credentials_enc, daily_limit, status, warmup_enabled, warmup_mode,
         warmup_daily_target, warmup_ramp_per_day, is_seed_pool,
         dns_health, dns_score, dns_checked_at
       ) values (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, $10, $11, $12,
         $13, $14, $15,
         $16::jsonb, $17, now()
       )
       -- Connecting a removed mailbox again brings its conversations back.
       on conflict (organization_id, lower(email)) do update set
         client_id=excluded.client_id, display_name=excluded.display_name, provider=excluded.provider,
         mx_group=excluded.mx_group, credentials_enc=excluded.credentials_enc, daily_limit=excluded.daily_limit,
         status=excluded.status, warmup_enabled=excluded.warmup_enabled, warmup_mode=excluded.warmup_mode,
         warmup_daily_target=excluded.warmup_daily_target, warmup_ramp_per_day=excluded.warmup_ramp_per_day,
         is_seed_pool=excluded.is_seed_pool, dns_health=excluded.dns_health, dns_score=excluded.dns_score,
         dns_checked_at=now(), archived_at=null, warmup_started_at=now(), last_error=null,
         bounce_base_sent=mailboxes.sent_total, bounce_base_bounced=mailboxes.bounced_total, bounce_rate=0, updated_at=now()
         where mailboxes.archived_at is not null
       returning id, email, domain, display_name, provider, mx_group, status, dns_score, dns_health`,
      [
        session.organizationId,
        body.clientId || null,
        email,
        domain,
        body.displayName.trim(),
        body.provider,
        detectedMxGroup,
        encryptJson(credentials),
        body.dailyLimit,
        initialStatus,
        enabled,
        body.warmupMode,
        body.warmupDailyTarget,
        body.warmupRampPerDay,
        body.isSeedPool,
        JSON.stringify(dnsReport),
        dnsReport.score,
      ],
    );

    let externalWarmupFailed = false;
    let externalWarmupNote: string | null = null;
    if (body.warmupEnabled && body.warmupMode === 'external') {
      const settings = await getOrgSettings(session.organizationId);
      const [firstName, ...rest] = body.displayName.trim().split(/\s+/);
      try {
        const sync = await syncMailboxToInstantlyWarmup(
          {
            email,
            firstName: firstName || 'Equipe',
            lastName: rest.join(' ') || 'Comercial',
            credentials,
            dailyWarmupTarget: body.warmupDailyTarget,
          },
          settings.instantlyApiKey,
        );
        externalWarmupFailed = !sync.synced;
        externalWarmupNote = sync.detail;
      } catch {
        externalWarmupFailed = true;
        externalWarmupNote = 'Aquecimento externo sem confirmação. Confira a conexão com o Instantly.';
      }
    }

    return Response.json(
      {
        mailbox: inserted.rows[0],
        dnsReport,
        externalWarmupNote,
        externalWarmupFailed,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
