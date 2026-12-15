// Keep the preview stable through hydration and edits. Rotate only on request.
export function previewSpintax(template: string, variant: number): string {
  const vars: Record<string, string> = {
    first_name: 'Rodrigo',
    nome: 'Rodrigo',
    company: 'Fintech Alpha',
    empresa: 'Fintech Alpha',
    role: 'CTO',
    cargo: 'CTO',
  };
  const withVars = template.replace(
    /\{\{\s*([a-zA-Z0-9_]+)(?:\s*\|\s*([^}]+))?\s*\}\}/g,
    (_m, k: string, fb?: string) => vars[k] || fb || '',
  );
  return withVars.replace(/(?<!\{)\{([^{}]+)\}(?!\})/g, (m, inner: string) => {
    if (!inner.includes('|')) return m;
    const parts = inner.split('|');
    return parts[variant % parts.length] || '';
  });
}
