import { query } from '../db/pool.js';
import { decryptJson, encryptJson } from '../security/crypto.js';

/** Keys of the services behind the product. Only the operator and the worker use them. */
export interface PlatformKeys {
  millionVerifierApiKey?: string;
  reoonApiKey?: string;
  inboxKitApiKey?: string;
  inboxKitWorkspace?: string;
  mailiveryApiKey?: string;
}

async function storedKeys(): Promise<PlatformKeys> {
  const { rows } = await query<{ settings_enc: string }>('select settings_enc from platform_settings');
  if (!rows[0]) return {};
  try {
    return decryptJson<PlatformKeys>(rows[0].settings_enc);
  } catch {
    return {}; // CREDENTIALS_ENCRYPTION_KEY changed. The keys must be typed again.
  }
}

/** The stored key wins. The environment variable is the fallback of the validators. */
export async function platformKeys(): Promise<PlatformKeys> {
  const stored = await storedKeys();
  return {
    ...stored,
    millionVerifierApiKey:
      stored.millionVerifierApiKey || process.env.MILLIONVERIFIER_API_KEY || undefined,
    reoonApiKey: stored.reoonApiKey || process.env.REOON_API_KEY || undefined,
  };
}

/** An empty value removes the key. An absent one keeps what is stored. */
export async function savePlatformKeys(userId: string, patch: PlatformKeys) {
  const next: Record<string, string | undefined> = { ...(await storedKeys()) };
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value) next[name] = value;
    else delete next[name];
  }
  await query(
    `insert into platform_settings(settings_enc,updated_by) values($1,$2)
     on conflict (id) do update set settings_enc=excluded.settings_enc,updated_by=excluded.updated_by,updated_at=now()`,
    [encryptJson(next), userId],
  );
}

export const platformReady = async () =>
  Boolean((await query('select 1 from platform_settings')).rowCount);
