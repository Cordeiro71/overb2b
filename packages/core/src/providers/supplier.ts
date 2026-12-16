/** A refusal or failure of a paid service. `uncertain` means the request may have been executed. */
export class SupplierError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown = null,
  ) {
    super(message);
  }
  get uncertain() {
    return this.status === 0 || this.status >= 500;
  }
}

export async function supplierRequest<T>(
  name: string,
  url: string,
  init: RequestInit,
  timeoutMs = 25_000,
): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) {
    throw new SupplierError(`${name}: ${e instanceof Error ? e.message : 'sem resposta'}`, 0);
  }
  let body: { message?: string; error?: unknown; code?: unknown } | null = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok || !body)
    throw new SupplierError(
      `${name} ${res.status}: ${String(body?.message || text).slice(0, 300)}`,
      res.ok ? 0 : res.status,
      body,
    );
  return body as T;
}
