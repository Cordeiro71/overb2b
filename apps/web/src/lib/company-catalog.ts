import { monthsAgo } from './catalog-period';
import { query } from '@overb2b/core';

export class CatalogError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message);
  }
}
export async function limitCatalog(org: string, actor: string, exporting = false) {
  const result = await query(
    `insert into company_catalog_usage as u(organization_id,actor,action) values($1,$2,$3)
 on conflict(organization_id,actor,action) do update set
 requests=case when u.since_at<=now()-$4::interval then 1 else u.requests+1 end,
 since_at=case when u.since_at<=now()-$4::interval then now() else u.since_at end
 where u.since_at<=now()-$4::interval or u.requests<$5 returning requests`,
    [org, actor, exporting ? 'export' : 'read', exporting ? '1 hour' : '1 minute', exporting ? 20 : 900],
  );
  if (!result.rowCount)
    throw new CatalogError(
      exporting ? 'Limite de 20 exportações por hora.' : 'Muitas consultas. Tente em um minuto.',
      429,
    );
}
export const paths = {
  status: 'health',
  cities: 'v1/busca',
  list: 'v1/estabelecimentos',
  summary: 'v1/estabelecimentos/resumo',
  points: 'v1/estabelecimentos/pontos',
  csv: 'v1/estabelecimentos.csv',
  selection: 'v1/selecao',
  density: 'v1/densidade',
} as const;
export async function catalog(
  path: keyof typeof paths,
  params = new URLSearchParams(),
  selection?: object,
) {
  return internalRequest(paths[path], params, selection);
}

const territoryPath =
  /^(?:meta\/(?:indicadores|ufs)|serie\/(?:indicadores|mapa|crescimento|lugar\/[0-9]{7})|setor\/(?:grade|opcoes)|area\/(?:totais|celulas)|geocode|busca|valores|mediana|ranking|geo\/(?:uf|municipios)|lugar\/(?:uf\/[A-Z]{2}|municipio\/[0-9]{7}|h3r[78]\/[0-9a-f]{15}))$/;
export async function territory(path: string, params = new URLSearchParams(), body?: object) {
  if (!territoryPath.test(path) || (path === 'area/totais') !== !!body)
    throw new CatalogError('Consulta indisponível.', 404);
  return internalRequest('territory/v1/' + path, params, body);
}
async function internalRequest(path: string, params: URLSearchParams, selection?: object) {
  const origin = process.env.COMPANIES_INTERNAL_URL?.replace(/\/+$/, '');
  if (!origin || !/^https?:\/\//.test(origin))
    throw new CatalogError('O catálogo de empresas não está configurado.');
  const res = await fetch(origin + '/' + path + '?' + params.toString(), {
    method: selection ? 'POST' : 'GET',
    body: selection ? JSON.stringify(selection) : undefined,
    headers: selection ? { 'content-type': 'application/json' } : undefined,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(path === 'health' ? 5000 : 60000),
  }).catch(() => null);
  if (!res || res.status >= 500)
    throw new CatalogError('Cadastro indisponível. Confira o serviço de empresas e o pacote de dados.');
  if (!res.ok) {
    const info = await res.json().catch(() => null);
    throw new CatalogError(info?.erro?.mensagem || 'Confira os filtros da busca.', 400);
  }
  return res;
}
export async function catalogData<T>(path: keyof typeof paths, params: URLSearchParams) {
  return (await (await catalog(path, params)).json()).data as T;
}
export async function botCompanies(args: Record<string, unknown>) {
  const cities = await catalogData<{ nome: string; uf: string; id: string }[]>(
    'cities',
    new URLSearchParams({ q: String(args.place) }),
  );
  if (!cities.length)
    return { message: 'Cidade não encontrada. Confira o nome ou o código IBGE.', cities };
  if (cities.length !== 1) return { message: 'Escolha a cidade pelo código IBGE.', cities };
  const params = new URLSearchParams({ municipio: cities[0].id, incluir_sede: 'true' });
  for (const key of [
    'porte',
    'abertura_de',
    'abertura_ate',
    'h3_r7',
    'h3_r8',
    'metodo_geo',
    'incluir_sede',
  ]) {
    if (args[key] !== undefined) params.set(key, String(args[key]));
  }
  if (args.name) params.set('q', String(args.name));
  if (typeof args.mei === 'boolean') params.set('mei', String(args.mei));
  type Stats = { data_ref: string; grupos: { codigo: string; descricao: string }[] };
  const summary = () => catalogData<Stats>('summary', params);
  const sector = String(args.sector || '')
    .trim()
    .toUpperCase();
  if (sector) {
    if (/^[A-U]$/.test(sector)) params.set('secao', sector);
    else if (/^\d{2}$/.test(sector)) params.set('divisao', sector);
    else if (/^\d{7}$/.test(sector)) params.set('cnae', sector);
    else {
      const norm = (s: string) =>
        s
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
      const options = (await summary()).grupos;
      const matches = options.filter((g) => norm(g.descricao).includes(norm(sector)));
      if (matches.length !== 1)
        return { message: 'Escolha um setor pelo código.', sectors: matches.length ? matches : options };
      params.set('secao', matches[0].codigo);
    }
  }
  if (args.opened_within_months)
    params.set('abertura_de', monthsAgo((await summary()).data_ref, Number(args.opened_within_months)));
  const bounds = ['min_lat', 'min_lon', 'max_lat', 'max_lon'];
  if (args.points || bounds.some((key) => args[key] !== undefined)) {
    for (const key of bounds) if (args[key] !== undefined) params.set(key, String(args[key]));
    params.set('limite', String(args.limit || 20));
    const { total, itens } = await catalogData<{ total: number; itens: unknown[] }>('points', params);
    return { city: cities[0], total, items: args.limit === 0 ? [] : itens };
  }
  const stats = await summary();
  params.set('ordem', String(args.ordem ?? 'recentes'));
  params.set('pagina', String(args.pagina ?? 1));
  params.set('limite', String(args.limit ?? 20));
  const items = args.limit === 0 ? [] : (await catalogData<{ itens: unknown[] }>('list', params)).itens;
  return { city: cities[0], stats, items };
}
