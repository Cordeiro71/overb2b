import { alreadyQualified, completeMeeting } from '@/lib/meetings';
import { z } from 'zod';
import { query, observe, todayQueue, withTransaction, blockAddress } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const change = z.object({
  threadId: id,
  clientId: id,
  key: z.string().regex(/^(?:m:-?\d+|c:\d+:-?\d+:-?\d+)$/),
  requestKey: z.string().uuid(),
  action: z.enum(['assign', 'snooze', 'resolved', 'dismiss', 'block', 'meeting']),
  owner: id.optional(),
  at: z.string().datetime().optional(),
  outcome: z.enum(['scheduled', 'held', 'qualified', 'cancelled', 'missed']).optional(),
  confirmed: z.boolean().optional(),
  next: z.string().trim().max(240).optional(),
});
const problem = (error: string, status = 400) => Response.json({ error }, { status });

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const client = new URL(request.url).searchParams.get('clientId');
    if (client && !id.safeParse(client).success) return problem('Cliente inválido.');
    const org = session.organizationId;
    const [items, users, metrics] = await Promise.all([
      todayQueue(org, client || null),
      query('select id,name from users where organization_id=$1 and is_active order by name,id', [org]),
      query(
        `select count(distinct thread_id) filter(where kind='reply') replies,
        count(distinct thread_id) filter(where kind='qualified') qualified
        from commercial_outcomes where organization_id=$1 and ($2::bigint is null or client_id=$2)
        and at_time>=now()-interval '30 days'`,
        [org, client || null],
      ),
    ]);
    await observe(org, items);
    return Response.json({
      items,
      users: users.rows,
      me: session.userId,
      metrics: metrics.rows[0],
      canImport: session.role !== 'member',
    });
  } catch (e) {
    return handleApiError(e);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const parsed = change.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return problem('Confira os dados da ação.');
    const { threadId, clientId, key, requestKey, action, owner, at, outcome, next } = parsed.data;
    const org = session.organizationId;
    return await withTransaction(async (tx) => {
      const lock = await tx.query(
        'select id from threads where id=$1 and client_id=$2 and organization_id=$3 for update',
        [threadId, clientId, org],
      );
      if (!lock.rowCount) return problem('Conversa indisponível.', 404);
      const prior = await tx.query(
        'select thread_id,item_key,action from recovery_actions where organization_id=$1 and request_key=$2',
        [org, requestKey],
      );
      if (prior.rowCount)
        return prior.rows[0].thread_id === threadId &&
          prior.rows[0].item_key === key &&
          prior.rows[0].action === action
          ? Response.json({ ok: true })
          : problem('Ação já utilizada.', 409);
      if (
        (
          await tx.query("select 1 from recovery_actions where thread_id=$1 and action='reply_pending'", [
            threadId,
          ])
        ).rowCount &&
        action !== 'block'
      )
        return problem('Há uma resposta sem confirmação. Abra a conversa e diga se ela saiu.', 409);
      const item = (await todayQueue(org, clientId, tx, threadId)).find((row) => row.key === key);
      if (!item || item.key !== key)
        return problem('Esta conversa mudou. Atualize a fila antes de continuar.', 409);
      await observe(org, [item], tx);
      const manual = key.startsWith('c:');
      if (action === 'assign') {
        if (
          !owner ||
          !(
            await tx.query('select id from users where id=$1 and organization_id=$2 and is_active', [
              owner,
              org,
            ])
          ).rowCount
        )
          return problem('Responsável indisponível.');
        await tx.query('update threads set owner_id=$2,updated_at=now() where id=$1', [threadId, owner]);
        if (manual)
          await tx.query('update commitments set owner_id=$2,updated_at=now() where id=$1', [
            key.split(':')[1],
            owner,
          ]);
      } else {
        if (action === 'meeting') {
          if (!outcome || !at || (outcome === 'qualified' && (!next || !parsed.data.confirmed)))
            return problem('Informe a reunião e o próximo passo.');
          if (outcome === 'scheduled' && Date.parse(at) <= Date.now())
            return problem('Escolha uma data futura.');
          if (outcome !== 'scheduled' && Date.parse(at) > Date.now())
            return problem('A reunião ainda não aconteceu.');
          if (outcome === 'qualified') {
            if (await alreadyQualified(tx, org, clientId, at, threadId))
              return problem('Esta reunião já foi qualificada neste horário.', 409);
            await completeMeeting(tx, org, threadId, at);
          }
        }
        if (action === 'block') {
          // Whoever wrote last may be a colleague of the contact, and the next reply would go to that address.
          const last = await tx.query<{ email: string }>(
            `select lower(from_email) email from messages where thread_id=$1 and direction='inbound' and not is_bounce
             order by sent_at desc,id desc limit 1`,
            [threadId],
          );
          for (const email of new Set([item.email.toLowerCase(), ...last.rows.map((r) => r.email)]))
            await blockAddress(tx, org, clientId, email, false, 'manual');
        } else if (action === 'meeting' && outcome === 'scheduled') {
          if (manual)
            await tx.query("update commitments set status='done',updated_at=now() where id=$1", [
              key.split(':')[1],
            ]);
          await tx.query(
            `insert into commitments (organization_id,client_id,thread_id,owner_id,action,due_at,timezone,source,source_key)
            values ($1,$2,$3,$4,'Registrar resultado da reunião',$5,'America/Sao_Paulo','manual',$6)`,
            [org, clientId, threadId, item.ownerId || session.userId, at, requestKey],
          );
        } else if (action === 'snooze') {
          if (!at || Date.parse(at) <= Date.now()) return problem('Escolha uma data futura.');
          if (manual)
            await tx.query('update commitments set due_at=$2,updated_at=now() where id=$1', [
              key.split(':')[1],
              at,
            ]);
          else
            await tx.query(
              `insert into commitments (organization_id,client_id,thread_id,owner_id,action,due_at,timezone,source,source_key,evidence)
            values ($1,$2,$3,$4,$5,$6,'America/Sao_Paulo','manual',$7,$8)`,
              [
                org,
                clientId,
                threadId,
                item.ownerId || session.userId,
                'Retomar · ' + item.subject.slice(0, 220),
                at,
                requestKey,
                item.evidence,
              ],
            );
        } else if (manual) {
          await tx.query('update commitments set status=$2,updated_at=now() where id=$1', [
            key.split(':')[1],
            action === 'dismiss' ? 'cancelled' : 'done',
          ]);
        }
      }
      await tx.query(
        `insert into recovery_actions (organization_id,client_id,thread_id,actor_id,request_key,item_key,action,details)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          org,
          clientId,
          threadId,
          session.userId,
          requestKey,
          key,
          action,
          JSON.stringify({
            owner,
            at,
            outcome,
            next,
            attended: outcome ? ['held', 'qualified'].includes(outcome) : undefined,
            needConfirmed: outcome === 'qualified',
            messageId: item.messageId,
            reason: item.reason,
            source: item.source,
          }),
        ],
      );
      return Response.json({ ok: true });
    });
  } catch (e) {
    return handleApiError(e);
  }
}
