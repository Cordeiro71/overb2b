import { z } from 'zod';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { setAutomationStatus } from '@/lib/automations';

const statusSchema = z.object({
  status: z.enum(['draft', 'active', 'paused', 'archived']),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const { status } = statusSchema.parse(await req.json());
    const result = await setAutomationStatus(session.organizationId, id, status);
    if ('error' in result)
      return Response.json({ error: result.error, issues: result.issues }, { status: result.status });
    return Response.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
