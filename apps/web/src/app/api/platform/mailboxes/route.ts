import { z } from 'zod';
import { archiveMailbox, query } from '@overb2b/core';
import { handleApiError, HttpError } from '@/lib/auth';
import { connectMailbox, mailboxSchema } from '@/lib/mailboxes';
import { requireOperator } from '@/lib/platform';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const delivery = mailboxSchema
  .omit({ clientId: true, isSeedPool: true })
  .extend({ organizationId: id, warmupMode: z.enum(['external', 'off']) });

/** Delivers a ready mailbox to an organization. Delivering the same address again replaces its access. */
export async function POST(req: Request) {
  try {
    await requireOperator();
    const parsed = delivery.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(parsed.error.errors[0]?.message || 'Dados inválidos.');
    const { organizationId, ...box } = parsed.data;
    if (!(await query('select 1 from organizations where id=$1', [organizationId])).rowCount)
      throw new HttpError('Organização não encontrada.', 404);
    const { dnsScore } = await connectMailbox(
      organizationId,
      { ...box, isSeedPool: false },
      true,
    );
    return Response.json({ ok: true, dns: dnsScore }, { status: 201 });
  } catch (e) {
    return handleApiError(e);
  }
}

export async function DELETE(req: Request) {
  try {
    await requireOperator();
    const parsed = id.safeParse(new URL(req.url).searchParams.get('id'));
    const box = parsed.success
      ? (
          await query<{ organization_id: string }>(
            'select organization_id from mailboxes where id=$1 and managed and archived_at is null',
            [parsed.data],
          )
        ).rows[0]
      : undefined;
    if (!box) throw new HttpError('Caixa não encontrada.', 404);
    await archiveMailbox(box.organization_id, parsed.data!);
    return Response.json({ ok: true });
  } catch (e) {
    return handleApiError(e);
  }
}
