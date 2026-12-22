// Keep the preview stable through hydration and edits. Rotate only on request.
export function previewSpintax(template: string, variant: number): string {
  const vars: Record<string, string> = {
    first_name: 'Rodrigo',
    primeiro_nome: 'Rodrigo',
    last_name: 'Alves',
    sobrenome: 'Alves',
    nome: 'Rodrigo',
    company: 'Fintech Alpha',
    empresa: 'Fintech Alpha',
    role: 'CTO',
    cargo: 'CTO',
  };
  let text = template.replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*([^}]*))?\s*\}\}/g,
    (_m, k: string, fb?: string) => vars[k] || fb?.trim() || '',
  );
  // The innermost choice first, as in the real send.
  for (let pass = 0, before = ''; pass < 25 && before !== text; pass += 1) {
    before = text;
    text = text.replace(/\{([^{}]+)\}/g, (m, inner: string) => {
      if (!inner.includes('|')) return m;
      const parts = inner.split('|');
      return parts[variant % parts.length] || '';
    });
  }
  return text;
}
