import { resolveMx, resolveTxt } from 'node:dns/promises';

export type MxProvider = 'google' | 'microsoft' | 'zoho' | 'other' | 'unknown';

export interface MxLookupResult {
  domain: string;
  mxHost: string | null;
  provider: MxProvider;
  records: Array<{ exchange: string; priority: number }>;
  /** The lookup itself failed. Nothing is known about the domain. */
  failed: boolean;
}

export interface DnsHealthReport {
  domain: string;
  checkedAt: string;
  score: number;
  mx: {
    ok: boolean;
    provider: MxProvider;
    primaryHost: string | null;
    /** The DNS did not answer. The report says nothing about the domain. */
    failed?: boolean;
  };
  spf: {
    ok: boolean;
    record: string | null;
    warning?: string;
  };
  dmarc: {
    ok: boolean;
    record: string | null;
    policy: 'none' | 'quarantine' | 'reject' | 'missing';
  };
  dkim: {
    ok: boolean;
    selectorFound: string | null;
    record: string | null;
  };
  recommendations: string[];
}

const DEFAULT_DKIM_SELECTORS = [
  'google',
  'selector1',
  'selector2',
  'default',
  'dkim',
  'mail',
  'k1',
  's1',
  'overb2b',
];

export function extractDomainFromEmail(email: string): string {
  const atIndex = email.lastIndexOf('@');
  if (atIndex === -1) return email.trim().toLowerCase();
  return email.slice(atIndex + 1).trim().toLowerCase();
}

export function classifyMxHost(mxHost: string | null): MxProvider {
  if (!mxHost) return 'unknown';
  const host = mxHost.toLowerCase();

  if (
    host.includes('google.com') ||
    host.includes('googlemail.com') ||
    host.includes('aspmx')
  ) {
    return 'google';
  }

  if (
    host.includes('outlook.com') ||
    host.includes('protection.outlook.com') ||
    host.includes('microsoft.com') ||
    host.includes('hotmail.com')
  ) {
    return 'microsoft';
  }

  if (host.includes('zoho.com') || host.includes('zohomail')) {
    return 'zoho';
  }

  return 'other';
}

export function mapMxProviderToGroup(provider: MxProvider): 'google' | 'microsoft' | 'other' {
  if (provider === 'google') return 'google';
  if (provider === 'microsoft') return 'microsoft';
  return 'other';
}

export async function lookupMxProvider(domainOrEmail: string): Promise<MxLookupResult> {
  const domain = extractDomainFromEmail(domainOrEmail);
  try {
    const records = await resolveMx(domain);
    const sorted = [...records].sort((a, b) => a.priority - b.priority);
    const primaryHost = sorted[0]?.exchange?.toLowerCase() ?? null;
    return {
      domain,
      mxHost: primaryHost,
      provider: classifyMxHost(primaryHost),
      records: sorted,
      failed: false,
    };
  } catch (error) {
    const code = (error as { code?: string }).code || '';
    return {
      domain,
      mxHost: null,
      provider: 'unknown',
      records: [],
      failed: !['ENOTFOUND', 'ENODATA', 'EBADNAME'].includes(code),
    };
  }
}

async function safeResolveTxt(hostname: string): Promise<string[]> {
  try {
    const chunks = await resolveTxt(hostname);
    return chunks.map((parts) => parts.join(''));
  } catch {
    return [];
  }
}

export async function checkDomainDnsHealth(
  domainOrEmail: string,
  extraSelectors: string[] = [],
): Promise<DnsHealthReport> {
  const domain = extractDomainFromEmail(domainOrEmail);
  const recommendations: string[] = [];

  // 1. MX
  const mxRes = await lookupMxProvider(domain);
  const mxOk = Boolean(mxRes.mxHost);
  if (!mxOk) {
    recommendations.push('Nenhum registro MX encontrado. O domínio não conseguirá receber respostas.');
  }

  // 2. SPF
  const rootTxt = await safeResolveTxt(domain);
  const spfRecords = rootTxt.filter((t) => t.toLowerCase().startsWith('v=spf1'));
  const spfRecord = spfRecords[0] ?? null;
  let spfWarning: string | undefined;
  if (!spfRecord) {
    recommendations.push('Adicione um registro TXT SPF (v=spf1 ...) autorizando seu provedor de envio.');
  } else if (spfRecords.length > 1) {
    spfWarning = 'Múltiplos registros SPF detectados (viola RFC 7208 — unifique em apenas um).';
    recommendations.push(spfWarning);
  } else if (spfRecord.includes('+all')) {
    spfWarning = 'SPF usa +all (permissivo demais). Use ~all ou -all.';
    recommendations.push(spfWarning);
  }
  const spfOk = Boolean(spfRecord) && spfRecords.length === 1 && !spfRecord?.includes('+all');

  // 3. DMARC
  const dmarcTxt = await safeResolveTxt(`_dmarc.${domain}`);
  const dmarcRecord = dmarcTxt.find((t) => t.toLowerCase().startsWith('v=dmarc1')) ?? null;
  let policy: 'none' | 'quarantine' | 'reject' | 'missing' = 'missing';
  if (dmarcRecord) {
    const match = dmarcRecord.match(/p=(none|quarantine|reject)/i);
    if (match) {
      policy = match[1].toLowerCase() as 'none' | 'quarantine' | 'reject';
    }
  } else {
    recommendations.push(
      'Configure o registro _dmarc (ex: v=DMARC1; p=quarantine; rua=mailto:dmarc@seudominio.com).',
    );
  }
  const dmarcOk = Boolean(dmarcRecord);

  // 4. DKIM (probe common selectors in parallel)
  const selectors = Array.from(new Set([...extraSelectors, ...DEFAULT_DKIM_SELECTORS]));
  let dkimSelector: string | null = null;
  let dkimRecord: string | null = null;

  const dkimChecks = await Promise.all(
    selectors.map(async (sel) => {
      const records = await safeResolveTxt(`${sel}._domainkey.${domain}`);
      const match = records.find((r) => r.toLowerCase().includes('v=dkim1') || r.includes('p='));
      return match ? { sel, match } : null;
    }),
  );
  const foundDkim = dkimChecks.find(Boolean);
  if (foundDkim) {
    dkimSelector = foundDkim.sel;
    dkimRecord = foundDkim.match;
  } else {
    recommendations.push(
      'DKIM não detectado nos seletores padrão (google, selector1, default). Ative a assinatura DKIM no painel do provedor.',
    );
  }
  const dkimOk = Boolean(dkimRecord);

  let score = 0;
  if (mxOk) score += 25;
  if (spfOk) score += 25;
  if (dkimOk) score += 25;
  if (dmarcOk) score += policy === 'reject' || policy === 'quarantine' ? 25 : 20;

  return {
    domain,
    checkedAt: new Date().toISOString(),
    score,
    mx: {
      ok: mxOk,
      provider: mxRes.provider,
      primaryHost: mxRes.mxHost,
      ...(mxRes.failed && { failed: true }),
    },
    spf: {
      ok: spfOk,
      record: spfRecord,
      warning: spfWarning,
    },
    dmarc: {
      ok: dmarcOk,
      record: dmarcRecord,
      policy,
    },
    dkim: {
      ok: dkimOk,
      selectorFound: dkimSelector,
      record: dkimRecord,
    },
    recommendations,
  };
}
