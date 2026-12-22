import { z } from 'zod';
import { encryptJson, platformKeys, query, saveMailbox, type MailboxCredentials } from '@overb2b/core';
import { HttpError } from './auth';
import { assertPublicMailHost } from './mail-host';

export const MANAGED =
  'Esta caixa é gerenciada pela OverRoi. Fale com o suporte para mudar o acesso, o envio ou remover.';

export const mailboxSchema = z.object({
  clientId: z.string().nullable().optional(),
  email: z.string().email('E-mail inválido'),
  displayName: z.string().trim().min(1, 'Informe o nome de exibição').max(120, 'Encurte o nome.'),
  provider: z.enum(['google', 'microsoft', 'smtp']).default('smtp'),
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
export type MailboxInput = z.infer<typeof mailboxSchema>;

/** Without the external service, the mailbox warms up in the network of the app. */
export async function warmupMode(
  wanted: MailboxInput['warmupMode'],
): Promise<MailboxInput['warmupMode']> {
  return wanted === 'external' && !(await platformKeys()).mailiveryApiKey ? 'native' : wanted;
}

/** These ports have a fixed kind of connection. The wrong one never answers. */
export function securePorts<T extends { smtpPort: number; smtpSecure: boolean; imapPort: number; imapSecure: boolean }>(
  c: T,
): T {
  return {
    ...c,
    smtpSecure: c.smtpPort === 465 || (![25, 587, 2525].includes(c.smtpPort) && c.smtpSecure),
    imapSecure: c.imapPort === 993 || (c.imapPort !== 143 && c.imapSecure),
  };
}

/** Connects a mailbox, or reconnects one that was removed. `managed` marks the ones delivered by the operator. */
export async function connectMailbox(organizationId: string, body: MailboxInput, managed = false) {
  const email = body.email.trim().toLowerCase();
  await assertPublicMailHost(body.smtpHost, body.imapHost);
  const credentials: MailboxCredentials = securePorts({
    smtpHost: body.smtpHost.trim(),
    smtpPort: body.smtpPort,
    smtpSecure: body.smtpSecure,
    imapHost: body.imapHost.trim(),
    imapPort: body.imapPort,
    imapSecure: body.imapSecure,
    username: body.username.trim(),
    password: body.password,
  });
  if (managed) {
    // Delivering again replaces the access. The history, the client and the warmup stay as they are.
    const { rows } = await query<{ id: string; email: string; status: string; dns_score: number }>(
      `update mailboxes set credentials_enc=$3,daily_limit=$4,display_name=$5,last_error=null,updated_at=now(),
         status=case when $6::boolean and status in ('warming','error') then 'ready'
           when status='error' then case when warmup_started_at<=now()-interval '14 days' then 'ready' else 'warming' end
           else status end
       where organization_id=$1 and lower(email)=$2 and managed and archived_at is null
       returning id,email,status,dns_score`,
      [
        organizationId,
        email,
        encryptJson(credentials),
        body.dailyLimit,
        body.displayName.trim(),
        body.skipWarmupLock,
      ],
    );
    if (rows[0]) return { mailbox: rows[0], dnsScore: rows[0].dns_score, credentials };
  }
  const saved = await saveMailbox({
    organizationId,
    clientId: body.clientId || null,
    email,
    displayName: body.displayName,
    provider: body.provider,
    credentials,
    dailyLimit: body.dailyLimit,
    ready: body.skipWarmupLock,
    warmupMode: body.warmupEnabled ? await warmupMode(body.warmupMode) : 'off',
    warmupDailyTarget: body.warmupDailyTarget,
    warmupRampPerDay: body.warmupRampPerDay,
    isSeedPool: body.isSeedPool,
    managed,
  });
  if (!saved)
    throw new HttpError(
      'Esta caixa já está conectada. Use Editar para trocar a senha ou o cliente.',
      409,
    );
  return { mailbox: saved, dnsScore: saved.dnsScore, credentials };
}
