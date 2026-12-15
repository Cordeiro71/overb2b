/**
 * RFC-4180 CSV parser with automatic delimiter detection (comma or semicolon — very common in PT-BR Excel exports).
 */

export interface ParsedLeadRow {
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  roleTitle: string | null;
  website: string | null;
  phone: string | null;
  customVars: Record<string, string>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function detectDelimiter(headerLine: string): string {
  const commas = (headerLine.match(/,/g) || []).length;
  const semicolons = (headerLine.match(/;/g) || []).length;
  return semicolons > commas ? ';' : ',';
}

export function splitCsvLine(line: string, delimiter: string): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      values.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  values.push(current.trim());
  return values;
}

function normalizeHeader(h: string): string {
  return h
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_');
}

export function parseLeadsCsv(csvText: string): {
  valid: ParsedLeadRow[];
  skipped: number;
} {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return { valid: [], skipped: 0 };
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(normalizeHeader);

  const valid: ParsedLeadRow[] = [];
  let skipped = 0;
  const seen = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i], delimiter);
    const record: Record<string, string> = {};
    headers.forEach((key, idx) => {
      if (key) record[key] = cols[idx] ?? '';
    });

    const rawEmail = (
      record.email ||
      record.e_mail ||
      record.work_email ||
      record.email_corporativo ||
      ''
    )
      .trim()
      .toLowerCase();

    if (!EMAIL_REGEX.test(rawEmail) || seen.has(rawEmail)) {
      skipped += 1;
      continue;
    }
    seen.add(rawEmail);

    const fullName = record.nome || record.name || record.full_name || '';
    const [autoFirst, ...autoRest] = fullName.split(/\s+/).filter(Boolean);

    const firstName = record.first_name || record.primeiro_nome || autoFirst || null;
    const lastName =
      record.last_name || record.sobrenome || (autoRest.length ? autoRest.join(' ') : null);
    const company = record.company || record.empresa || record.organization || null;
    const roleTitle = record.role || record.title || record.cargo || record.role_title || null;
    const website = record.website || record.site || record.domain || null;
    const phone = record.phone || record.telefone || record.whatsapp || null;

    const knownKeys = new Set([
      'email',
      'e_mail',
      'work_email',
      'email_corporativo',
      'nome',
      'name',
      'full_name',
      'first_name',
      'primeiro_nome',
      'last_name',
      'sobrenome',
      'company',
      'empresa',
      'organization',
      'role',
      'title',
      'cargo',
      'role_title',
      'website',
      'site',
      'domain',
      'phone',
      'telefone',
      'whatsapp',
    ]);

    const customVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(record)) {
      if (!knownKeys.has(k) && v) {
        customVars[k] = v;
      }
    }

    valid.push({
      email: rawEmail,
      firstName,
      lastName,
      company,
      roleTitle,
      website,
      phone,
      customVars,
    });
  }

  return { valid, skipped };
}
