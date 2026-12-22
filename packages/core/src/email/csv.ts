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

// Separators and brackets could turn one address into two at the mail server.
const EMAIL_REGEX = /^[^\s@,;:<>"()[\]\\]+@[^\s@,;:<>"()[\]\\]+\.[^\s@,;:<>"()[\]\\]{2,}$/;
export const isEmailAddress = (value: string) => value.length <= 254 && EMAIL_REGEX.test(value);

function detectDelimiter(headerLine: string): string {
  return [',', ';', '\t']
    .map((d) => ({ d, n: headerLine.split(d).length }))
    .reduce((best, x) => (x.n > best.n ? x : best)).d;
}

/** Splits the whole text, so a quoted cell may hold line breaks. Blank lines are dropped. */
export function parseCsvRows(text: string, delimiter?: string): string[][] {
  let source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\0/g, '');
  // Excel writes its own separator hint in the first line.
  const hint = source.match(/^\s*"?sep=(.)"?[^\n]*\n/i);
  if (hint) source = source.slice(hint[0].length);
  source = source.replace(/^\n+/, '');
  const sep = delimiter ?? hint?.[1] ?? detectDelimiter(source.split('\n', 1)[0]);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && !cell.trim()) {
      // A quote in the middle of a value, as in 15" monitor, is only a character.
      cell = '';
      quoted = true;
    } else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') endRow();
    else cell += ch;
  }
  endRow();
  return rows;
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
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { valid: [], skipped: 0 };
  }
  const headers = rows[0].map(normalizeHeader);

  const valid: ParsedLeadRow[] = [];
  let skipped = 0;
  const seen = new Set<string>();

  for (const cols of rows.slice(1)) {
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

    if (!isEmailAddress(rawEmail) || seen.has(rawEmail)) {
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
