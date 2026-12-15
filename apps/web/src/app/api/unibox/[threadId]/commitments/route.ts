import { z } from 'zod';
import { inferReason, query, withTransaction } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

type Context = { params: Promise<{ threadId: string }> };
const id = z.string().regex(/^[1-9]\d{0,17}$/);
const change = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('create'),
    confirmConflict: z.boolean().optional(),
    action: z.string().trim().min(1).max(240),
    owner: id,
    dueAt: z.string().datetime(),
    timezone: z
      .string()
      .min(1)
      .max(80)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('pt-BR', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }),
    key: z.string().uuid(),
  }),
  z.object({ kind: z.literal('close'), id, status: z.enum(['done', 'cancelled']) }),
]);
const missing = () => Response.json({ error: 'Conversa ou retorno indisponível.' }, { status: 404 });

export async function GET(_req: Request, ctx: Context) {
  try {
    const session = await requireSession();
    const { threadId } = await ctx.params;
    if (!id.safeParse(threadId).success) return missing();
    const org = session.organizationId;
    const thread = await query(
      'select owner_id from threads where organization_id=$1 and id=$2 and client_id is not null',
      [org, threadId],
    );
    if (!thread.rowCount) return missing();
    const {
      rows: [message],
    } = await query(
      `select m.body_text,m.sent_at,m.auto_reply,t.ai_category from conversation_messages m join threads t on t.id=m.thread_id where m.thread_id=$1 and m.direction='inbound' order by m.sent_at desc,m.id desc limit 1`,
      [threadId],
    );
    const suggestion =
      message &&
      inferReason(message.body_text || '', message.sent_at, message.ai_category, message.auto_reply);
    const [owners, items] = await Promise.all([
      query('select id,name from users where organization_id=$1 and is_active order by name,id', [org]),
      query(
        `select c.id,c.action,c.due_at,u.name from commitments c
         join users u on u.id=c.owner_id
         where c.organization_id=$1 and c.thread_id=$2 and c.status='open' order by c.due_at,c.id`,
        [org, threadId],
      ),
    ]);
    return Response.json({
      suggested:
        suggestion &&
        ['absence', 'return'].includes(suggestion.reason) &&
        suggestion.due.getTime() > Date.now()
          ? suggestion.due
          : null,
      owners: owners.rows,
      items: items.rows,
      owner: thread.rows[0].owner_id ?? session.userId,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request, ctx: Context) {
  try {
    const session = await requireSession();
    const { threadId } = await ctx.params;
    const input = change.safeParse(await req.json().catch(() => null));
    if (!id.safeParse(threadId).success || !input.success) {
      return Response.json({ error: 'Confira a ação, a data e o responsável.' }, { status: 400 });
    }
    const data = input.data;
    const org = session.organizationId;
    return await withTransaction(async (tx) => {
      const {
        rows: [thread],
      } = await tx.query(
        `select t.client_id,t.contact_email,t.ai_category from threads t
         join clients c on c.id=t.client_id and c.organization_id=t.organization_id
         where t.organization_id=$1 and t.id=$2 for update of t`,
        [org, threadId],
      );
      if (!thread) return missing();
      if (data.kind === 'close') {
        const closed = await tx.query(
          `update commitments set status=$4,updated_at=now()
           where organization_id=$1 and thread_id=$2 and id=$3 and status in ('open',$4)`,
          [org, threadId, data.id, data.status],
        );
        return closed.rowCount ? Response.json({ ok: true }) : missing();
      }
      const blocked = await tx.query(
        `select 1 from suppression_list where organization_id=$1 and (client_id is null or client_id=$2)
         and lower(email)=lower($3)`,
        [org, thread.client_id, thread.contact_email],
      );
      if (blocked.rowCount || ['unsubscribe', 'bounce', 'not_interested'].includes(thread.ai_category)) {
        return Response.json({ error: 'Contato bloqueado para retorno.' }, { status: 409 });
      }
      await tx.query('select id from users where id=$1 and organization_id=$2 for update', [
        data.owner,
        org,
      ]);
      if (
        !data.confirmConflict &&
        (
          await tx.query(
            `select 1 from commitments where organization_id=$1 and owner_id=$2 and status='open' and source_key<>$4 and due_at between $3::timestamptz-interval '15 min' and $3::timestamptz+interval '15 min' limit 1`,
            [org, data.owner, data.dueAt, data.key],
          )
        ).rowCount
      )
        return Response.json(
          {
            conflict: true,
            error: 'Há outro compromisso em até 15 minutos desse horário. Manter os dois?',
          },
          { status: 409 },
        );
      const saved = await tx.query(
        `insert into commitments (organization_id,client_id,thread_id,owner_id,action,due_at,timezone,source,source_key)
         select $1,$2,$3,id,$5,$6,$7,'manual',$8 from users
         where organization_id=$1 and id=$4 and is_active
         on conflict do nothing returning id`,
        [org, thread.client_id, threadId, data.owner, data.action, data.dueAt, data.timezone, data.key],
      );
      if (saved.rowCount) {
        await tx.query("update threads set owner_id=$2,status='open',updated_at=now() where id=$1", [
          threadId,
          data.owner,
        ]);
        return Response.json({ id: saved.rows[0].id }, { status: 201 });
      }
      const previous = await tx.query(
        `select id from commitments where organization_id=$1 and thread_id=$2
         and source='manual' and source_key=$3 and action=$4 and due_at=$5 and owner_id=$6`,
        [org, threadId, data.key, data.action, data.dueAt, data.owner],
      );
      return previous.rowCount
        ? Response.json(previous.rows[0])
        : Response.json({ error: 'Confira o responsável ou recarregue a conversa.' }, { status: 409 });
    });
  } catch (err) {
    return handleApiError(err);
  }
}
