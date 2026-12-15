import { z } from 'zod';
import {
  query,
  getAutomationTrigger,
  validateAutomationDefinition,
  type AutomationDefinition,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const statusSchema = z.object({
  status: z.enum(['draft', 'active', 'paused', 'archived']),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = statusSchema.parse(await req.json());

    const autoRes = await query<{ id: string; definition: AutomationDefinition }>(
      `select id, definition from automations where id = $1 and organization_id = $2`,
      [id, session.organizationId],
    );
    const auto = autoRes.rows[0];
    if (!auto) {
      return Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
    }

    if (body.status === 'active') {
      if (getAutomationTrigger(auto.definition)?.data.trigger.kind === 'schedule')
        return Response.json(
          { error: 'Agendamento diário indisponível. Escolha entrada manual ou por importação.' },
          { status: 422 },
        );
      const issues = validateAutomationDefinition(auto.definition);
      if (issues.length > 0) {
        return Response.json(
          {
            error: 'Corrija as pendências destacadas no fluxo antes de ativar.',
            issues,
          },
          { status: 422 },
        );
      }
    }

    const upd = await query(
      `update automations set status = $3, updated_at = now()
       where id = $1 and organization_id = $2
       returning id, status`,
      [id, session.organizationId, body.status],
    );

    return Response.json({ automation: upd.rows[0] });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: 'Status inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
