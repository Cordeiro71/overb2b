import { getOverRoiIdClient, platformReady, savePlatformKeys, type SessionPayload } from '@overb2b/core';
import { HttpError, requireAdmin } from './auth';
import { getOrgSettings, updateOrgSettings } from './org-settings';

const known = new Map<string, { yes: boolean; at: number }>();

/**
 * The operator runs the installation and is the administrator of OverRoi ID. Being the owner of an
 * organization is not enough: every customer is the owner of theirs. Any doubt counts as a no.
 */
export async function isOperator(session: SessionPayload): Promise<boolean> {
  const sub = session.overroiSub;
  if (!sub || session.role === 'member') return false;
  const last = known.get(sub);
  const age = last ? Date.now() - last.at : Infinity;
  if (last && age < 5 * 60_000) return last.yes;
  try {
    const client = getOverRoiIdClient();
    if (!client) return false;
    const yes = (await client.getEntitlements({ sub })).admin === true;
    known.set(sub, { yes, at: Date.now() });
    return yes;
  } catch {
    // A short failure in OverRoi ID must not lock the operator out.
    return Boolean(last?.yes && age < 60 * 60_000);
  }
}

/** Answers as if the address did not exist, so nobody learns there is something here. */
export async function requireOperator(): Promise<SessionPayload> {
  const session = await requireAdmin();
  if (!(await isOperator(session))) throw new HttpError('Página não encontrada.', 404);
  return session;
}

/** The validator keys used to live in the operator's own organization. Moves them once. */
export async function adoptKeys(session: SessionPayload) {
  if (await platformReady()) return;
  const { millionVerifierApiKey, reoonApiKey } = await getOrgSettings(session.organizationId);
  if (!millionVerifierApiKey && !reoonApiKey) return;
  await savePlatformKeys(session.userId, { millionVerifierApiKey, reoonApiKey });
  await updateOrgSettings(session.organizationId, { millionVerifierApiKey: '', reoonApiKey: '' });
}
