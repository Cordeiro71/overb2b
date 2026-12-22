import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import { createReadSource, type ReadSourceOptions } from '@overroi/connect/reader';
import { query, withTransaction, getOverRoiConfig, encryptJson, decryptJson } from '@overb2b/core';
import { requireSession } from '@/lib/auth';
import { z } from 'zod';

const providers = {
  overintel: {
    origin: process.env.OVERINTEL_READ_ORIGIN,
    path: '/api/read/v1',
    resource: 'overintel',
    route: '/profile',
  },
  leadcore: {
    origin: process.env.LEADCORE_READ_ORIGIN,
    path: '/read/v1',
    resource: 'leadcore',
    route: '/leads',
  },
  overdata: {
    origin: process.env.OVERDATA_READ_ORIGIN,
    path: '/read/v1',
    resource: 'overdata',
    route: '/summary',
  },
};
const fail = (error: string, status = 400) => Response.json({ error }, { status });
type Context = { params: Promise<{ provider: string }> };
function stores(provider: string): Pick<ReadSourceOptions, 'attempts' | 'connections'> {
  return {
    attempts: {
      async put(a) {
        await query(
          `insert into commercial_attempts(owner_id,provider,state_hash,browser_hash,expires_at,payload,source_ref) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict(owner_id,provider) do update set state_hash=$3,browser_hash=$4,expires_at=$5,payload=$6,source_ref=$7,claimed=false,choice=null`,
          [a.ownerId, provider, a.stateHash, a.browserHash, a.expiresAt, a.payload, a.sourceRef],
        );
      },
      async claim(a) {
        const {
          rows: [r],
        } = await query(
          `update commercial_attempts set claimed=true where owner_id=$1 and provider=$2 and state_hash=$3 and browser_hash=$4 and expires_at>$5 and not claimed returning *`,
          [a.ownerId, provider, a.stateHash, a.browserHash, a.nowMs],
        );
        return r
          ? { ...a, sourceRef: r.source_ref, payload: r.payload, expiresAt: Number(r.expires_at) }
          : null;
      },
      async saveChoice(a) {
        return !!(
          await query(
            'update commercial_attempts set choice=$4,expires_at=$5 where owner_id=$1 and provider=$2 and state_hash=$3 and claimed',
            [a.ownerId, provider, a.stateHash, a.choice, a.expiresAt],
          )
        ).rowCount;
      },
      async peekChoice(a) {
        const {
          rows: [r],
        } = await query(
          'select * from commercial_attempts where owner_id=$1 and provider=$2 and browser_hash=$3 and expires_at>$4 and choice is not null',
          [a.ownerId, provider, a.browserHash, a.nowMs],
        );
        return r
          ? { ...a, stateHash: r.state_hash, choice: r.choice, expiresAt: Number(r.expires_at) }
          : null;
      },
      async takeChoice(a) {
        return !!(
          await query(
            'update commercial_attempts set choice=null where state_hash=$1 and choice=$2 and provider=$3 and expires_at>$4',
            [a.stateHash, a.choice, provider, Date.now()],
          )
        ).rowCount;
      },
    },
    connections: {
      async list(owner) {
        return (
          await query(
            'select id,owner_id "ownerId",tenant_id "tenantId",origin "targetOrigin",sub,sealed from commercial_connections where provider=$1 and owner_id=$2',
            [provider, owner],
          )
        ).rows as Awaited<ReturnType<ReadSourceOptions['connections']['list']>>;
      },
      async finish(a) {
        return withTransaction(async (tx) => {
          if (
            !(
              await tx.query(
                'delete from commercial_attempts where provider=$1 and owner_id=$2 and state_hash=$3 and claimed and choice is null and expires_at>$4',
                [provider, a.ownerId, a.stateHash, Date.now()],
              )
            ).rowCount
          )
            return false;
          await tx.query(
            `insert into commercial_connections(owner_id,provider,tenant_id,origin,sub,sealed) values($1,$2,$3,$4,$5,$6)
       on conflict(owner_id,provider,tenant_id) do update set origin=$4,sub=$5,sealed=$6`,
            [a.ownerId, provider, a.tenantId, a.targetOrigin, a.sub, a.sealed],
          );
          return true;
        });
      },
      async remove(owner, id) {
        return withTransaction(async (tx) => {
          await tx.query('delete from commercial_attempts where owner_id=$1 and provider=$2', [
            owner,
            provider,
          ]);
          return !!(
            await tx.query(
              'delete from commercial_connections where owner_id=$1 and provider=$2 and id=$3',
              [owner, provider, id],
            )
          ).rowCount;
        });
      },
      async replaceSealed(a) {
        return !!(
          await query(
            'update commercial_connections set sealed=$5 where owner_id=$1 and provider=$2 and id=$3 and sealed=$4',
            [a.ownerId, provider, a.id, a.previous, a.sealed],
          )
        ).rowCount;
      },
    },
  };
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
async function handle(request: Request, ctx: Context) {
  const { provider } = await ctx.params;
  if (!Object.hasOwn(providers, provider)) return fail('Provedor desconhecido.', 404);
  const target = providers[provider as keyof typeof providers];
  const actor = await requireSession();
  if (actor.role === 'member' || !actor.overroiSub)
    return fail('Use um administrador vinculado ao OverRoi ID.', 403);
  const cfg = getOverRoiConfig();
  if (!target.origin || !process.env.OVERB2B_READ_SEAL_KEY || !cfg.clientSecret || !cfg.oidcEnabled)
    return fail('Conector ainda não provisionado.', 503);
  const url = new URL(request.url),
    callback = request.method === 'GET';
  if (!callback && request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return fail('Envie JSON.', 415);
  const data = callback ? {} : await request.json();
  const jar = await cookies(),
    name = 'ob2b_read_' + provider;
  const cookie = {
    get: () => jar.get(name)?.value,
    set(value: string, opts: object) {
      jar.set(name, value, opts);
    },
    clear() {
      jar.delete(name);
    },
  };
  let client = String(data.client || '');
  if (callback) {
    const {
      rows: [a],
    } = await query(
      'select owner_id from commercial_attempts where state_hash=$1 and provider=$2 and browser_hash=$3',
      [sha(url.searchParams.get('state') || ''), provider, sha(cookie.get() || '')],
    );
    client = a?.owner_id.split(':')[2] || '';
  }
  const {
    rows: [c],
  } = /^\d{1,18}$/.test(client)
    ? await query(
        `select c.name from clients c join organizations o on o.id=c.organization_id where c.id=$1 and c.organization_id=$2 and c.status='active' and coalesce(o.overroi_account_status,'active')<>'blocked'`,
        [client, actor.organizationId],
      )
    : { rows: [] };
  if (!c) return fail('Cliente indisponível.', 403);
  const ownerId = [actor.organizationId, actor.userId, client].join(':');
  const session = { sub: actor.overroiSub };
  const api = createReadSource({
    issuer: cfg.idUrl,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    product: 'overb2b',
    target: { ...target, origin: target.origin },
    redirectUri: cfg.appUrl + '/api/commercial/connect/' + provider,
    sealKey: process.env.OVERB2B_READ_SEAL_KEY,
    ...stores(provider),
  });
  const base = { session, ownerId, cookie };
  if (callback) {
    const result = await api.callback({
      ...base,
      query: {
        state: url.searchParams.get('state')!,
        code: url.searchParams.get('code') || undefined,
        error: url.searchParams.get('error') || undefined,
      },
    });
    const choices = result.tenants.filter((t) => t.authorized || t.canAuthorize);
    await query(
      'update commercial_attempts set payload=$3 where owner_id=$1 and provider=$2 and browser_hash=$4 and choice is not null',
      [ownerId, provider, encryptJson(choices), sha(cookie.get() || '')],
    );
    return Response.redirect(cfg.appUrl + '/preferences?connect=' + provider + '&client=' + client, 303);
  }
  if (data.action === 'begin') return Response.json(await api.begin(base));
  if (data.action === 'confirm') {
    if (data.destination !== c.name) return fail('Confirme o destino.');
    return Response.json(
      await api.confirm({ ...base, tenantId: String(data.tenant), confirmedName: String(data.name) }),
    );
  }
  if (data.action === 'list') {
    const {
      rows: [a],
    } = await query(
      'select payload from commercial_attempts where provider=$1 and owner_id=$2 and browser_hash=$3 and expires_at>$4 and choice is not null',
      [provider, ownerId, sha(cookie.get() || ''), Date.now()],
    );
    return Response.json({
      connections: await api.connections(base),
      choices: a ? decryptJson(a.payload) : null,
    });
  }
  const connectionId = z.string().regex(/^\d+$/).parse(data.id);
  if (data.action === 'disconnect') return Response.json(await api.disconnect({ ownerId, connectionId }));
  if (data.action !== 'read') return fail('Operação inválida.');
  const { token, tenantId } = await api.accessToken({ ...base, connectionId });
  const dest = new URL(target.path + target.route, target.origin);
  dest.searchParams.set('tenant_id', tenantId);
  if (provider !== 'overdata')
    dest.searchParams.set('q', z.string().trim().min(2).max(160).parse(data.q));
  if (provider === 'leadcore') dest.searchParams.set('limit', '10');
  const res = await fetch(dest, {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok)
    return fail('A origem não autorizou ou não concluiu a consulta.', res.status === 403 ? 403 : 502);
  const content = await res.text();
  if (content.length > 200000) return fail('Refine a busca.');
  return Response.json({ result: JSON.parse(content) }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(request: Request, ctx: Context) {
  try {
    return await handle(request, ctx);
  } catch {
    return fail('Não foi possível validar a conexão. Confira a autorização no OverRoi ID.', 409);
  }
}
/** The browser arrives here from OverRoi ID. A page of raw JSON would leave the person without a way back. */
export async function GET(request: Request, ctx: Context) {
  const { provider } = await ctx.params;
  const back = (error: string) =>
    Response.redirect(getOverRoiConfig().appUrl + '/preferences?connect_error=' + encodeURIComponent(error), 303);
  try {
    const answer = await handle(request, ctx);
    if (answer.status < 400 || !Object.hasOwn(providers, provider)) return answer;
    return back(answer.status === 503 ? 'indisponivel' : 'cliente');
  } catch {
    return back('autorizacao');
  }
}
