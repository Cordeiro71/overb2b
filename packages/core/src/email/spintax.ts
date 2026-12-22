/**
 * Spintax & Template Renderer for Cold Email
 * Supports nested spintax: "{Olá|Oi|Bom dia} {{first_name|tudo bem}}"
 * Enforces clean plain-text output (no open-tracking pixels or spammy HTML).
 */

export function resolveSpintax(input: string, randomFn: () => number = Math.random): string {
  // Innermost {a|b|c} blocks first, so nested ones resolve from the inside out.
  const regex = /\{([^{}]+)\}/g;
  let current = input;
  let guard = 0;

  while (guard < 25) {
    guard += 1;
    let replaced = false;
    current = current.replace(regex, (fullMatch, inner: string, at: number, text: string) => {
      // {{name|fallback}} is a variable, not a choice.
      const variable =
        text[at - 1] === '{' &&
        text[at + fullMatch.length] === '}' &&
        /^\s*[a-zA-Z0-9_.-]+\s*(\||$)/.test(inner);
      if (!inner.includes('|') || variable) {
        return fullMatch;
      }
      replaced = true;
      const options = inner.split('|');
      const idx = Math.floor(randomFn() * options.length);
      return options[Math.min(idx, options.length - 1)] ?? '';
    });
    if (!replaced) break;
  }

  return current;
}

// Other spellings people use for the standard fields. The CSV reader accepts them as column names too.
const ALIASES: Record<string, string> = {
  primeiro_nome: 'first_name',
  nome: 'first_name',
  sobrenome: 'last_name',
  empresa: 'company',
  cargo: 'role',
  role_title: 'role',
  telefone: 'phone',
  whatsapp: 'phone',
  site: 'website',
};

export function renderVariables(
  template: string,
  variables: Record<string, string | null | undefined>,
): string {
  // The fallback may be empty: {{first_name|}} means "nothing when the name is missing".
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*([^}]*))?\s*\}\}/g, (_m, key: string, fallback?: string) => {
    const value = [key, ALIASES[key]]
      .map((k) => (k && Object.hasOwn(variables, k) ? variables[k] : null))
      .find((v) => v !== undefined && v !== null && String(v).trim().length > 0);
    if (value) {
      return String(value).trim();
    }
    return fallback ? fallback.trim() : '';
  });
}

export function stripHtmlToPlainText(text: string): string {
  return text
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    // Real tags only. <https://site.com> and <ana@empresa.com> are text.
    .replace(/<\/?[a-z][a-z0-9]*(?:\s[^>]*)?\/?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SPECIAL = '{|}';
const MARKS = '\uE001\uE002\uE003';

export function renderColdEmail(
  subjectTemplate: string,
  bodyTemplate: string,
  variables: Record<string, string | null | undefined>,
  options: { plainTextOnly?: boolean; randomFn?: () => number } = {},
): { subject: string; bodyText: string } {
  const randomFn = options.randomFn ?? Math.random;
  // A company called "Foo | Bar" is data. Hide the special characters until the choices are made.
  const hidden = Object.fromEntries(
    Object.entries(variables).map(([k, v]) => [
      k,
      v == null ? v : String(v).replace(/[{|}]/g, (c) => MARKS[SPECIAL.indexOf(c)]),
    ]),
  );
  const spin = (template: string) =>
    resolveSpintax(renderVariables(template, hidden), randomFn).replace(
      /[\uE001-\uE003]/g,
      (c) => SPECIAL[MARKS.indexOf(c)],
    );

  const subject = spin(subjectTemplate).replace(/\s+/g, ' ').trim();
  const spunBody = spin(bodyTemplate);
  const bodyText =
    options.plainTextOnly !== false ? stripHtmlToPlainText(spunBody) : spunBody.trim();

  return { subject, bodyText };
}
