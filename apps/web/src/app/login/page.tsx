import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';
import { LoginClient } from './login-client';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  const cfg = getOverRoiConfig();
  return (
    <LoginClient
      oidcEnabled={cfg.oidcEnabled}
      oidcConfigured={hasOverRoiServerCredentials(cfg)}
      idUrl={cfg.idUrl}
    />
  );
}
