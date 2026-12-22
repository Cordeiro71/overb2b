import {
  decryptJson,
  encryptJson,
  query,
  type OrganizationIntegrationSettings,
} from '@overb2b/core';

export async function getOrgSettings(
  organizationId: string,
): Promise<OrganizationIntegrationSettings> {
  const res = await query<{ settings_enc: string | null }>(
    `select settings_enc from organizations where id = $1`,
    [organizationId],
  );
  const enc = res.rows[0]?.settings_enc;
  if (!enc) return {};
  try {
    return decryptJson<OrganizationIntegrationSettings>(enc);
  } catch {
    return {};
  }
}

export async function updateOrgSettings(
  organizationId: string,
  patch: Partial<OrganizationIntegrationSettings>,
): Promise<OrganizationIntegrationSettings> {
  const res = await query<{ settings_enc: string | null }>(
    `select settings_enc from organizations where id = $1`,
    [organizationId],
  );
  const enc = res.rows[0]?.settings_enc;
  // Fails when the encryption key changed. Saving over it would erase the other settings.
  const current = enc ? decryptJson<OrganizationIntegrationSettings>(enc) : {};
  const merged: OrganizationIntegrationSettings = { ...current };

  for (const [k, v] of Object.entries(patch) as Array<
    [keyof OrganizationIntegrationSettings, string | undefined]
  >) {
    if (v === undefined) continue;
    if (v === '') {
      delete merged[k];
    } else {
      merged[k] = v.trim();
    }
  }

  await query(
    `update organizations set settings_enc = $2, updated_at = now() where id = $1`,
    [organizationId, encryptJson(merged)],
  );
  return merged;
}

export function maskSecret(value?: string): string {
  if (!value) return '';
  if (value.length <= 8) return '••••••••';
  return `${value.slice(0, 4)}••••••••${value.slice(-4)}`;
}
