import { z } from 'zod';
import {
  applyHistory,
  readHistoryCsv,
  removeHistory,
  stageHistory,
  query,
  withTransaction,
  type HistoryJob,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('pause'), clientId: id, paused: z.boolean() }),
  z.object({
    action: z.literal('start'),
    clientId: id,
    mailboxId: id,
    source: z.enum(['imap', 'csv']),
    days: z.number().int().min(1).max(90),
    includeSent: z.boolean(),
    mapping: z.array(z.number().int().nonnegative()).length(5).optional(),
    csv: z.string().max(1000000).optional(),
  }),
  z.object({ action: z.enum(['apply', 'retry', 'cancel', 'undo']), id, clientId: id }),
]);
const error = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    if (session.role === 'member') return error('Apenas administradores podem importar.', 403);
    const client = new URL(request.url).searchParams.get('clientId') || null;
    if (client && !id.safeParse(client).success) return error('Cliente inválido.');
    const args = [session.organizationId, client];
    const [boxes, jobs] = await Promise.all([
      query(
        `select m.id,m.client_id,c.name,m.email,c.recovery_paused from mailboxes m
        join clients c on c.id=m.client_id and c.organization_id=m.organization_id
        where m.organization_id=$1 and ($2::bigint is null or m.client_id=$2) and c.status='active' and m.archived_at is null
        order by c.name,m.email`,
        args,
      ),
      query(
        `select i.id,i.mailbox_id,i.client_id,b.email,c.name,i.status,i.source,i.scanned,i.skipped,
          i.processed,i.sent_covered,i.error,i.created_at,i.since_at,i.until_at,
          case when i.status='preview' then (select count(distinct email)::int from recovery_entries where import_id=i.id) end contacts,
          case when i.status='preview' then (select count(distinct email)::int from recovery_entries where import_id=i.id and opt_out) end blocked
        from recovery_imports i join mailboxes b on b.id=i.mailbox_id and b.organization_id=i.organization_id
        join clients c on c.id=i.client_id and c.organization_id=i.organization_id
        where i.organization_id=$1 and ($2::bigint is null or i.client_id=$2) and i.status not in ('cancelled','undone')
        order by (i.status='applied'),i.id desc`,
        args,
      ),
    ]);
    return Response.json({ boxes: boxes.rows, jobs: jobs.rows });
  } catch (e) {
    return handleApiError(e);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    if (session.role === 'member') return error('Apenas administradores podem importar.', 403);
    const input = schema.safeParse(await request.json().catch(() => null));
    if (!input.success) return error('Confira a caixa, o período e o arquivo.');
    const data = input.data,
      org = session.organizationId;
    if (data.action === 'pause') {
      const result = await query(
        'update clients set recovery_paused=$3 where id=$1 and organization_id=$2',
        [data.clientId, org, data.paused],
      );
      return result.rowCount ? Response.json({ ok: true }) : error('Cliente indisponível.', 404);
    }
    if (data.action === 'start') {
      let entries: ReturnType<typeof readHistoryCsv> = [];
      if (data.source === 'csv') {
        if (Buffer.byteLength(data.csv || '') > 1000000) return error('Use um CSV de até 1 MB.');
        try {
          entries = readHistoryCsv(data.csv || '', data.mapping);
        } catch (e) {
          return error((e as Error).message);
        }
      }
      return await withTransaction(async (tx) => {
        const result = await tx.query<HistoryJob>(
          `insert into recovery_imports (organization_id,client_id,mailbox_id,requested_by,source,status,
             since_at,until_at,include_sent)
           select m.organization_id,c.id,m.id,$4,$5,$6,now()-$7::int*interval '24 hours',now(),$8
           from mailboxes m join clients c on c.id=m.client_id and c.organization_id=m.organization_id
           where m.organization_id=$1 and c.id=$2 and m.id=$3 and c.status='active'
           on conflict do nothing returning *`,
          [
            org,
            data.clientId,
            data.mailboxId,
            session.userId,
            data.source,
            data.source === 'csv' ? 'preview' : 'queued',
            data.days,
            data.source === 'imap' && data.includeSent,
          ],
        );
        const job = result.rows[0];
        if (!job) return error('Caixa indisponível ou com uma importação em andamento.', 409);
        if (data.source === 'csv') {
          const added = await stageHistory(tx, job, entries);
          await tx.query(
            'update recovery_imports set scanned=$2,processed=$3,skipped=$2::int-$3::int where id=$1',
            [job.id, entries.length, added],
          );
        }
        return Response.json({ id: job.id }, { status: 201 });
      });
    }
    return await withTransaction(async (tx) => {
      const {
        rows: [job],
      } = await tx.query<HistoryJob>(
        `select * from recovery_imports
        where organization_id=$1 and client_id=$2 and id=$3 for update`,
        [org, data.clientId, data.id],
      );
      if (!job) return error('Importação não encontrada.', 404);
      if (data.action === 'apply' && job.status === 'preview') {
        const allowed = await tx.query(
          `select 1 from recovery_imports i join mailboxes b on b.id=i.mailbox_id and b.client_id=i.client_id
          join clients c on c.id=i.client_id where i.id=$1 and i.updated_at>=now()-interval '24 hours' and c.status='active'`,
          [job.id],
        );
        if (!allowed.rowCount)
          return error('Prévia expirada ou caixa desvinculada. Cancele e reinicie a leitura.', 409);
        await applyHistory(tx, job);
      } else if (data.action === 'retry' && job.status === 'failed') {
        await tx.query(
          "update recovery_imports set status='queued',error=null,lease_until=null,updated_at=now() where id=$1",
          [job.id],
        );
      } else if (
        (data.action === 'cancel' && ['queued', 'reading', 'preview', 'failed'].includes(job.status)) ||
        (data.action === 'undo' && job.status === 'applied')
      ) {
        await removeHistory(tx, job);
      } else return error('O estado da importação mudou. Confira o histórico.', 409);
      return Response.json({ ok: true });
    });
  } catch (e) {
    return handleApiError(e);
  }
}
