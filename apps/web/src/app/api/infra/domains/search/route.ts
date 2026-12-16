import { inboxKitSearch, SupplierError } from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin } from '@/lib/auth';
import { MAX_DOMAIN_PRICE, supplier } from '@/lib/infra';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const term = (new URL(req.url).searchParams.get('q') || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9.-]/g, '');
    if (term.length < 3 || term.length > 60) throw new HttpError('Digite pelo menos 3 letras.');
    const found = await inboxKitSearch(await supplier(), term).catch((e) => {
      if (e instanceof SupplierError) {
        console.error('[Domínios]', e.message);
        throw new HttpError('A busca de domínios não respondeu. Tente de novo em instantes.', 503);
      }
      throw e;
    });
    return Response.json({
      domains: found.filter((d) => d.price !== null && d.price <= MAX_DOMAIN_PRICE).slice(0, 10),
    });
  } catch (e) {
    return handleApiError(e);
  }
}
