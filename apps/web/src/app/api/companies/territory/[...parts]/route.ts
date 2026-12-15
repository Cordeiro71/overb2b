import { query } from '@overb2b/core';
import { requireSession, handleApiError } from '@/lib/auth';
import { CatalogError, territory, limitCatalog } from '@/lib/company-catalog';
import { z } from 'zod';

const coordinate = z.tuple([z.number().min(-74).max(-32), z.number().min(-35).max(6)]);
const shape = z
  .object({
    nivel: z.enum(['h3r7', 'h3r8']),
    anel: z.array(coordinate).min(3).max(400).optional(),
    circulo: z
      .object({
        lon: z.number().min(-74).max(-32),
        lat: z.number().min(-35).max(6),
        raio_m: z.number().min(50).max(30000),
      })
      .optional(),
  })
  .strict()
  .refine((x) => {
    if (x.circulo) return !x.anel;
    if (!x.anel) return false;
    const span = (n: number) => {
      const a = x.anel!.map((p) => p[n]);
      return Math.max(...a) - Math.min(...a);
    };
    return span(0) * span(1) <= (x.nivel === 'h3r7' ? 4 : 0.7);
  });
type Context = { params: Promise<{ parts: string[] }> };
const fail = (error: string, status = 400) => Response.json({ error }, { status });
async function request(req: Request, ctx: Context) {
  try {
    const s = await requireSession();
    const path = (await ctx.params).parts.join('/');
    const params = new URL(req.url).searchParams;
    const exporting = path === 'ranking' && params.get('formato') === 'csv';
    if (
      params.toString().length > 10000 ||
      Array.from(params.keys()).some((k) => params.getAll(k).length !== 1) ||
      (!exporting && params.has('formato'))
    )
      return fail('Confira os filtros.');
    if (path === 'setor/grade' && !params.get('celulas')) {
      const box = ['min_lon', 'min_lat', 'max_lon', 'max_lat'];
      if (
        !box.every((k) => params.has(k) && Number.isFinite(Number(params.get(k)))) ||
        Math.abs(Number(params.get('max_lon')) - Number(params.get('min_lon'))) > 2 ||
        Math.abs(Number(params.get('max_lat')) - Number(params.get('min_lat'))) > 2
      )
        return fail('Aproxime para ver a grade.');
    }
    await limitCatalog(s.organizationId, s.userId, exporting);
    let body;
    if (req.method === 'POST') {
      if (path !== 'area/totais' || !req.headers.get('content-type')?.startsWith('application/json'))
        return fail('Consulta indisponível.', 404);
      if (Number(req.headers.get('content-length')) > 32000) return fail('Reduza a área.', 413);
      const result = shape.safeParse(await req.json().catch(() => null));
      if (!result.success) return fail('Confira os limites da área desenhada.');
      body = result.data;
    }
    const upstream = await territory(path, params, body);
    if (exporting)
      await query(
        'insert into company_catalog_exports(organization_id,user_id,filters) values($1,$2,$3)',
        [s.organizationId, s.userId, { ...Object.fromEntries(params), path }],
      );
    return new Response(upstream.body, {
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'Content-Type': exporting ? 'text/csv; charset=utf-8' : 'application/json',
        'Cache-Control': /^(geo|meta)\//.test(path) ? 'private, max-age=3600' : 'private, no-store',
        ...(exporting ? { 'Content-Disposition': 'attachment; filename="ranking.csv"' } : {}),
      },
    });
  } catch (e) {
    return e instanceof CatalogError ? fail(e.message, e.status) : handleApiError(e);
  }
}
export { request as GET, request as POST };
