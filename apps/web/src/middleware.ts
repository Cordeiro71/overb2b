import { NextResponse, type NextRequest } from 'next/server';

// Keep city and public filters through login. The authenticated layout still checks the session.
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  const filters = new URLSearchParams();
  for (const key of [
    'municipio',
    'vista',
    'uf',
    'secao',
    'divisao',
    'cnae',
    'porte',
    'mei',
    'meses',
    'q',
    'ordem',
    'pagina',
    'h3_r7',
    'h3_r8',
  ]) {
    const value = request.nextUrl.searchParams.get(key);
    if (!value) continue;
    if (key === 'h3_r7' || key === 'h3_r8') {
      if (value.length <= 1759 && /^(?:8[78][0-9a-f]{13},)*8[78][0-9a-f]{13}$/.test(value))
        filters.set(key, value);
    } else if (value.length <= 60) filters.set(key, value);
  }
  headers.set('x-market-filters', filters.toString());
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: '/companies/market' };
