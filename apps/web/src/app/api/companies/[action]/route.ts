import { z } from 'zod';
import { eventKey, importMarketRows, query, withTransaction } from '@overb2b/core';
import { requireSession, handleApiError } from '@/lib/auth';
import { catalog, CatalogError, limitCatalog } from '@/lib/company-catalog';

type Context = { params: Promise<{ action: string }> };
const fail = (error: string, status = 400) => Response.json({ error }, { status });
const handle = (e: unknown) =>
  e instanceof CatalogError ? fail(e.message, e.status) : handleApiError(e);
const route = z.enum(['status', 'cities', 'list', 'summary', 'points', 'density', 'csv']);
const keys = new Set(
  'municipio secao divisao cnae porte mei abertura_de abertura_ate metodo_geo incluir_sede q ordem pagina limite h3_r7 h3_r8 min_lat min_lon max_lat max_lon resolucao'.split(
    ' ',
  ),
);
export async function GET(req: Request, ctx: Context) {
  try {
    const s = await requireSession();
    const path = route.safeParse((await ctx.params).action);
    if (!path.success) return fail('Consulta indisponível.', 404);
    const params = new URL(req.url).searchParams;
    if (
      params.toString().length > 10000 ||
      Array.from(params.keys()).some((k) => !keys.has(k) || params.getAll(k).length !== 1)
    )
      return fail('Confira os filtros.');
    await limitCatalog(s.organizationId, s.userId, path.data === 'csv');
    const result = await catalog(path.data, params);
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    if (path.data === 'status')
      return Response.json(
        {
          ...(await result.json()),
          admin: s.role !== 'member',
          tiles: process.env.COMPANIES_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        },
        { headers },
      );
    if (path.data === 'csv') {
      await query(
        'insert into company_catalog_exports(organization_id,user_id,filters) values($1,$2,$3)',
        [s.organizationId, s.userId, Object.fromEntries(params)],
      );
      return new Response(result.body, {
        headers: {
          ...headers,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="empresas.csv"',
        },
      });
    }
    return new Response(result.body, { headers: { ...headers, 'Content-Type': 'application/json' } });
  } catch (e) {
    return handle(e);
  }
}
const schema = z
  .object({
    client: z.string().regex(/^[1-9]\d{0,17}$/),
    municipio: z.string().regex(/^\d{7}$/),
    cnpjs: z
      .array(z.string().regex(/^[A-Z0-9]{12}\d{2}$/))
      .min(1)
      .max(100),
    token: z.string().optional(),
    apply: z.boolean(),
  })
  .strict();
type RecordRow = {
  cnpj: string;
  nome_exibicao: string;
  desc_cnae_principal: string | null;
  sigla_uf: string;
  porte: string | null;
  data_inicio_atividade: string | null;
};
export async function POST(req: Request, ctx: Context) {
  try {
    const s = await requireSession();
    if ((await ctx.params).action !== 'selection') return fail('Operação indisponível.', 404);
    if (s.role === 'member') return fail('A inclusão no Radar exige acesso de administrador.', 403);
    if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      return fail('Envie a seleção como JSON.', 415);
    }
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail('Selecione até 100 empresas e o cliente de destino.');
    const { client, municipio, cnpjs, apply, token } = parsed.data;
    const org = s.organizationId;
    const check = `select c.name,p.offer from clients c join organizations o on o.id=c.organization_id left join commercial_profiles p on p.client_id=c.id
 where c.organization_id=$1 and c.id=$2 and c.status='active' and coalesce(o.overroi_account_status,'active')<>'blocked'`;
    if (!(await query(check, [org, client])).rowCount) return fail('Cliente indisponível.', 404);
    await limitCatalog(org, s.userId);
    const result = await catalog('selection', undefined, { municipio, cnpjs });
    const { data }: { data: { data_ref: string; itens: RecordRow[] } } = await result.json();
    const records = data.itens;
    const selected = new Set(cnpjs);
    if (
      !data.data_ref ||
      records.length !== selected.size ||
      records.some((r) => !selected.delete(r.cnpj))
    )
      return fail('A seleção mudou. Atualize a lista.', 409);
    const rows = records.map((r) => ({
      cnpj: r.cnpj,
      name: r.nome_exibicao.slice(0, 200),
      segment: r.desc_cnae_principal || '',
      region: r.sigla_uf,
      size: r.porte || '',
      date: r.data_inicio_atividade,
    }));
    return await withTransaction(async (tx) => {
      const {
        rows: [destination],
      } = await tx.query(check + ' for update of c', [org, client]);
      if (!destination) return fail('Cliente indisponível.', 404);
      if (!destination.offer)
        return fail('Defina a oferta em Preferências antes de incluir empresas.', 409);
      const save = (commit: boolean) =>
        importMarketRows(tx, org, client, 'receita', data.data_ref, rows, commit, municipio);
      const counts = await save(false);
      const digest = eventKey(
        org,
        s.userId,
        client,
        municipio,
        data.data_ref,
        JSON.stringify([destination, rows, counts]),
      );
      if (!apply) return Response.json({ ...counts, destination: destination.name, token: digest });
      if (digest !== token)
        return fail('O cadastro ou o destino mudou. Confira a seleção novamente.', 409);
      if (!counts.added) return fail('Nenhuma empresa nova para incluir.');
      return Response.json(await save(true));
    });
  } catch (e) {
    return handle(e);
  }
}
