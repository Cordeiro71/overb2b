import { query, prepareCases, todayQueue, observe, isBlockedIpAddress, eventKey } from '@overb2b/core';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';

export async function checkPage(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hostname.endsWith('.local')
  )
    throw Error();
  const { address } = await lookup(url.hostname, { family: 4 });
  if (isBlockedIpAddress(address)) throw Error();
  // Pin the checked address, keep the original TLS hostname, never follow redirects.
  return new Promise<string>((resolve, reject) => {
    const req = get(
      url,
      {
        agent: false,
        family: 4,
        lookup: (_host, _opts, cb) => cb(null, address, 4),
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'OverB2B/1.0 (authorized commercial monitoring)', Accept: 'text/html' },
      },
      (res) => {
        if (res.statusCode !== 200 || !res.headers['content-type']?.includes('text/html')) {
          res.destroy();
          reject(Error());
          return;
        }
        res.setEncoding('utf8');
        let text = '';
        res.on('data', (chunk) => {
          text += chunk;
          if (text.length > 500000) {
            res.destroy();
            reject(Error());
          }
        });
        res.on('error', reject);
        res.on('end', () =>
          resolve(
            text
              .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim(),
          ),
        );
      },
    );
    req.on('error', reject);
  });
}
export async function monitor(fetchText = checkPage) {
  if (fetchText === checkPage && process.env.DRY_RUN_MODE?.toLowerCase() === 'true') return;
  const {
    rows: [r],
  } = await query(`with due as (
 select r.company_id,p.offer from radar_accounts r join commercial_profiles p on p.client_id=r.client_id
 join clients c on c.id=r.client_id and c.status='active' join organizations o on o.id=c.organization_id
 join users u on u.id=r.watch_by and u.is_active and u.role in ('owner','admin')
 where r.next_check<=now() and not c.recovery_paused and coalesce(o.overroi_account_status,'active')<>'blocked'
 order by next_check limit 1 for update of r skip locked)
 update radar_accounts r set next_check=now()+interval '6 hours' from due where r.company_id=due.company_id returning r.*,due.offer current_offer`);
  if (!r) return;
  try {
    const text = await fetchText(r.site);
    if (!text) throw Error();
    const index = text.toLowerCase().indexOf(r.keyword.toLowerCase());
    const evidence = index < 0 ? '' : text.slice(Math.max(0, index - 80), index + 160);
    const hash = eventKey(evidence);
    await query(
      `with touched as (update radar_accounts set checked_at=now(),digest=$4,check_error=null where company_id=$1 and site=$2 and keyword=$3 and watch_by=$5 returning *)
   insert into commercial_events(organization_id,client_id,company_id,source,external_id,kind,evidence,occurred_at,offer,decision)
   select organization_id,client_id,company_id,'site',$6,'change',$7,now(),$8,'review' from touched
   where $9::boolean on conflict do nothing`,
      [
        r.company_id,
        r.site,
        r.keyword,
        hash,
        r.watch_by,
        eventKey(r.company_id, r.site, hash),
        evidence,
        r.current_offer,
        !!r.digest && hash !== r.digest && index >= 0,
      ],
    );
  } catch {
    await query(
      "update radar_accounts set checked_at=now(),check_error='Leitura indisponível' where company_id=$1 and site=$2",
      [r.company_id, r.site],
    );
  }
}

export async function commercialTick() {
  const { rows } =
    await query(`select c.id,c.organization_id from clients c join organizations o on o.id=c.organization_id where
  not c.recovery_paused and c.status='active' and coalesce(o.overroi_account_status,'active')<>'blocked'
  and exists(select 1 from threads t where t.client_id=c.id)`);
  let failures = 0;
  for (const c of rows) {
    try {
      const items = await todayQueue(c.organization_id, c.id);
      await observe(c.organization_id, items);
      await prepareCases(c.organization_id, c.id, items);
    } catch {
      failures++;
    }
  }
  await Promise.all(Array.from({ length: 4 }, () => monitor()));
  if (failures) throw Error('Não foi possível processar a fila de ' + failures + ' cliente(s).');
}
