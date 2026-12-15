import { fetchOverRoiApps, type OverRoiApp } from '@overroi/id-sdk';
import { getOverRoiConfig } from '@overb2b/core';

const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedApps: { url: string; fetchedAt: number; apps: OverRoiApp[] } | null = null;

/**
 * Server-side cached proxy for OverRoi ID's public ecosystem app catalog (`OverRoiAppSwitcher`).
 * Keeps browser CSP strict — the browser only ever talks to OverB2B's own origin.
 */
export async function GET() {
  const cfg = getOverRoiConfig();
  if (!cfg.appSwitcherEnabled) {
    return Response.json({ enabled: false, current: cfg.productSlug, apps: [] });
  }

  const now = Date.now();
  if (cachedApps && cachedApps.url === cfg.idUrl && now - cachedApps.fetchedAt < CACHE_TTL_MS) {
    return Response.json({
      enabled: true,
      current: cfg.productSlug,
      apps: cachedApps.apps,
    });
  }

  try {
    const apps = await fetchOverRoiApps(cfg.idUrl, { timeoutMs: 4_000 });
    cachedApps = { url: cfg.idUrl, fetchedAt: now, apps };
    return Response.json({
      enabled: true,
      current: cfg.productSlug,
      apps,
    });
  } catch (err) {
    console.warn('[OverRoi Apps] Falha ao buscar catálogo:', err instanceof Error ? err.message : err);
    return Response.json({
      enabled: true,
      current: cfg.productSlug,
      apps: cachedApps?.apps ?? [],
    });
  }
}
