import { z } from 'zod';
import { organizationPlan } from '@overb2b/core';
import { handleApiError, HttpError, requireSession } from '@/lib/auth';
import { checkFirstBox, firstSteps, saveFirstDraft } from '@/lib/first-steps';
import { confirmFirstTest, sendFirstTest } from '@/lib/first-delivery';
import { MailboxAccessError } from '@/lib/mailboxes';

const id = z.string().regex(/^[1-9]\d{0,18}$/);
const revision = z.string().uuid();
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('dismiss'), clientId: id.nullable() }).strict(),
  z.object({ action: z.literal('reopen'), clientId: id.nullable() }).strict(),
  z.object({ action: z.literal('check'), clientId: id, mailboxId: id }).strict(),
  z
    .object({
      action: z.literal('save'),
      clientId: id,
      mailboxId: id.nullish(),
      campaignId: id.nullable(),
      revision: revision.nullable(),
      subject: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .regex(/^[^\r\n\0]+$/),
      body: z
        .string()
        .trim()
        .min(1)
        .max(10000)
        .regex(/^[^\0]+$/),
    })
    .strict(),
  z
    .object({
      action: z.literal('send'),
      clientId: id,
      campaignId: id,
      mailboxId: id,
      revision,
      attempt: revision,
    })
    .strict(),
  z.object({ action: z.literal('confirm'), clientId: id, attempt: revision }).strict(),
]);

const respond = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
function failure(e: unknown) {
  if (e instanceof MailboxAccessError) return e.response();
  if (e instanceof z.ZodError)
    return Response.json({ error: 'Confira o cliente, os campos e a prévia.' }, { status: 400 });
  if (['42P01', '42703'].includes((e as { code?: string })?.code ?? ''))
    return respond({ available: false, visible: false });
  return handleApiError(e);
}

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const clientId = id.nullable().parse(new URL(req.url).searchParams.get('clientId') || null);
    return respond(await firstSteps(session, clientId));
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const input = action.parse(await req.json().catch(() => null));
    if (input.action === 'dismiss' || input.action === 'reopen')
      return respond(await firstSteps(session, input.clientId, input.action));
    const member = session.role === 'member';
    if (member && input.action !== 'save')
      throw new HttpError('Peça a um administrador para conferir a caixa.', 403);
    if (input.action === 'send' || input.action === 'check') {
      const plan = await organizationPlan(session.organizationId, 'fresh');
      if (plan.state !== 'active' || plan.limits.mailboxes === 0)
        throw new HttpError('Confira o acesso às caixas no seu plano.', 402);
    }
    switch (input.action) {
      case 'check':
        await checkFirstBox(session, input.clientId, input.mailboxId);
        break;
      case 'save':
        await saveFirstDraft(session, input);
        break;
      case 'send':
        await sendFirstTest(session, input);
        break;
      case 'confirm':
        await confirmFirstTest(session, input);
        break;
    }
    const done = member || input.action === 'confirm';
    return respond(await firstSteps(session, input.clientId, done ? 'result' : undefined));
  } catch (e) {
    return failure(e);
  }
}
