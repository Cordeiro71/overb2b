import { z } from 'zod';
import { getOverRoiWorkspaceContext, query } from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin, requireSession } from '@/lib/auth';

const syncSchema = z.object({
  action: z.enum(['sync_agency_clients', 'sync_team_payer']),
});

export async function GET() {
  try {
    const session = await requireSession();
    const workspace = await getOverRoiWorkspaceContext(session.overroiSub);
    return Response.json(workspace, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    if (!session.overroiSub) {
      return Response.json(
        { error: 'Vincule sua conta ao OverRoi ID antes de sincronizar Equipes ou Agência.' },
        { status: 400 },
      );
    }

    const body = syncSchema.parse(await req.json());
    const workspace = await getOverRoiWorkspaceContext(session.overroiSub);

    if (body.action === 'sync_team_payer') {
      if (session.role !== 'owner')
        throw new HttpError('Só o proprietário da organização pode trocar quem paga.', 403);
      if (!workspace.payerSub) {
        return Response.json(
          { error: 'Nenhum pagador encontrado no OverRoi ID para esta conta.' },
          { status: 404 },
        );
      }
      await query(
        `update organizations set owner_overroi_sub = $2, plan_checked_at = null, updated_at = now() where id = $1`,
        [session.organizationId, workspace.payerSub],
      );
      return Response.json({ ok: true, payerSub: workspace.payerSub });
    }

    // sync_agency_clients: idempotently creates or updates OverB2B clients bound to OverRoi ID agency client subs
    if (!workspace.agency || !workspace.agency.staff) {
      return Response.json(
        { error: 'Esta conta não está configurada como gerente de agência no OverRoi ID.' },
        { status: 403 },
      );
    }

    let created = 0;
    let updated = 0;
    for (const c of workspace.agency.clients) {
      const existing = await query<{ id: string }>(
        `select id from clients
         where organization_id = $1 and payer_overroi_sub = $2
         limit 1`,
        [session.organizationId, c.sub],
      );
      if (existing.rows[0]) {
        await query(
          `update clients set name = $2, updated_at = now() where id = $1`,
          [existing.rows[0].id, c.label || 'Cliente OverRoi'],
        );
        updated += 1;
      } else {
        await query(
          `insert into clients (organization_id, name, icp_profile, payer_overroi_sub, notes)
           values ($1, $2, 'mixed', $3, 'Sincronizado via Agência OverRoi ID')`,
          [session.organizationId, c.label || 'Cliente OverRoi', c.sub],
        );
        created += 1;
      }
    }

    return Response.json({
      ok: true,
      created,
      updated,
      total: workspace.agency.clients.length,
      partial: workspace.agency.partial,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: 'Ação inválida.' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
