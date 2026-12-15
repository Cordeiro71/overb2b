import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';
import { RegisterClient } from './register-client';

export const dynamic = 'force-dynamic';

export default function RegisterPage() {
  const cfg = getOverRoiConfig();
  return (
    <RegisterClient
      oidcEnabled={cfg.oidcEnabled}
      oidcConfigured={hasOverRoiServerCredentials(cfg)}
      idUrl={cfg.idUrl}
    />
  );
}
