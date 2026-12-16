import { organizationPlan } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { planSummary } from '@/lib/plan';

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    if (new URL(req.url).searchParams.has('fresh'))
      await organizationPlan(session.organizationId, 'fresh');
    return Response.json(await planSummary(session.organizationId), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    return handleApiError(e);
  }
}
