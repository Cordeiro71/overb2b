/**
 * Spintax & Template Renderer for Cold Email
 * Supports nested spintax: "{Olá|Oi|Bom dia} {{first_name|tudo bem}}"
 * Enforces clean plain-text output (no open-tracking pixels or spammy HTML).
 */

export function resolveSpintax(input: string, randomFn: () => number = Math.random): string {
  // Match innermost {a|b|c} blocks (avoiding {{variable}} double braces)
  const regex = /(?<!\{)\{([^{}]+)\}(?!\})/g;
  let current = input;
  let guard = 0;

  while (guard < 25) {
    guard += 1;
    let replaced = false;
    current = current.replace(regex, (fullMatch, inner: string) => {
      if (!inner.includes('|')) {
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

export function renderVariables(
  template: string,
  variables: Record<string, string | null | undefined>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*([^}]+))?\s*\}\}/g, (_m, key: string, fallback?: string) => {
    const value = variables[key];
    if (value !== undefined && value !== null && String(value).trim().length > 0) {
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
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function renderColdEmail(
  subjectTemplate: string,
  bodyTemplate: string,
  variables: Record<string, string | null | undefined>,
  options: { plainTextOnly?: boolean; randomFn?: () => number } = {},
): { subject: string; bodyText: string } {
  const randomFn = options.randomFn ?? Math.random;
  const subjectWithVars = renderVariables(subjectTemplate, variables);
  const bodyWithVars = renderVariables(bodyTemplate, variables);

  const subject = resolveSpintax(subjectWithVars, randomFn).replace(/\s+/g, ' ').trim();
  const spunBody = resolveSpintax(bodyWithVars, randomFn);
  const bodyText =
    options.plainTextOnly !== false ? stripHtmlToPlainText(spunBody) : spunBody.trim();

  return { subject, bodyText };
}
