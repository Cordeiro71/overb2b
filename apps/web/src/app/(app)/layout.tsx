import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { navigationOptions } from '@/lib/client-options';
import { getOverRoiConfig } from '@overb2b/core';
import { getVerifiedSession } from '@/lib/auth';
import { planState, plansUrl } from '@/lib/plan';
import { resolveOverAssistOrigin } from '@/lib/overassist';
import { ClientProvider } from '@/components/ClientContext';
import { AppShell } from '@/components/AppShell';
import { OverAssistLoader } from '@/components/OverAssistLoader';

export const dynamic = 'force-dynamic';

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const session = await getVerifiedSession();
  if (!session) {
    const filters = (await headers()).get('x-market-filters');
    if (filters !== null && filters.length < 2048) {
      const path = '/companies/market' + (filters ? '?' + filters : '');
      redirect('/login?next=' + encodeURIComponent(path));
    }
    redirect('/login');
  }

  const [{ name: organizationName, clients }, plan] = await Promise.all([
    navigationOptions(session.organizationId),
    planState(session.organizationId),
  ]);
  const scope = session.organizationId + '-' + session.userId;

  const cfg = getOverRoiConfig();
  let assistOrigin: string | null = null;
  if (cfg.overAssistEnabled) {
    try {
      assistOrigin = resolveOverAssistOrigin(cfg.overAssistOrigin);
    } catch {
      assistOrigin = null;
    }
  }

  return (
    <ClientProvider
      key={scope}
      scope={scope}
      canManage={session.role !== 'member'}
      initialClients={clients}
    >
      <AppShell
        user={{
          name: session.name,
          email: session.email,
          organizationName,
          linkedToOverRoi: Boolean(session.overroiSub),
        }}
        idUrl={cfg.idUrl}
        plan={plan}
        plansUrl={plansUrl()}
      >
        {children}
      </AppShell>
      {assistOrigin ? <OverAssistLoader origin={assistOrigin} /> : null}
    </ClientProvider>
  );
}
