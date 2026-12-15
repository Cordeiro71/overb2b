const DEFAULT_ORIGIN = 'https://assist.overroi.app';
const SCRIPT_ID = 'overassist-overlay-script';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const EXCLUDED_PATH_PREFIXES = ['/login', '/register', '/api'] as const;

export function isOverAssistEnabled(value: string | undefined): boolean {
  return value === 'true';
}

export function isOverAssistExcludedPath(pathname: string): boolean {
  return EXCLUDED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function resolveOverAssistOrigin(
  raw: string | undefined,
  opts?: { allowHttpLoopback?: boolean },
): string {
  const value = (raw ?? '').trim();
  if (!value) return DEFAULT_ORIGIN;
  const parsed = new URL(value);
  const allowHttpLoopback = opts?.allowHttpLoopback ?? process.env.NODE_ENV !== 'production';
  const okProtocol =
    parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' && allowHttpLoopback && LOOPBACK_HOSTS.has(parsed.hostname));
  if (
    !okProtocol ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new TypeError(
      allowHttpLoopback
        ? 'OVERASSIST_ORIGIN inválido: informe uma origem HTTPS (ou HTTP em loopback) sem caminho'
        : 'OVERASSIST_ORIGIN inválido: informe uma origem HTTPS sem caminho em produção',
    );
  }
  return parsed.origin;
}

export function mountOverAssist(opts: {
  enabled: boolean;
  origin?: string;
  app: string;
}): HTMLScriptElement | null {
  if (!opts.enabled || typeof document === 'undefined') return null;
  const origin = resolveOverAssistOrigin(opts.origin);
  const existing =
    document.getElementById(SCRIPT_ID) ?? document.querySelector('script[data-overassist="true"]');
  if (existing) return existing as HTMLScriptElement;

  const script = document.createElement('script');
  script.id = SCRIPT_ID;
  script.defer = true;
  script.src = `${origin}/overlay.js`;
  script.setAttribute('data-overassist', 'true');
  script.setAttribute('data-api', origin);
  script.setAttribute('data-app', opts.app);
  script.setAttribute('data-theme', 'auto');
  (document.head ?? document.documentElement)?.appendChild(script);
  return script;
}
