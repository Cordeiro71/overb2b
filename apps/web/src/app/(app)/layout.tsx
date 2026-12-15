import { redirect } from 'next/navigation';
import { getOverRoiConfig, query } from '@overb2b/core';
import { getVerifiedSession } from '@/lib/auth';
import { resolveOverAssistOrigin } from '@/lib/overassist';
import { ClientProvider } from '@/components/ClientContext';
import { AppShell } from '@/components/AppShell';
import { OverAssistLoader } from '@/components/OverAssistLoader';

export const dynamic = 'force-dynamic';

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect('/login');
  }

  const orgRes = await query<{ name: string }>(`select name from organizations where id = $1`, [
    session.organizationId,
  ]);
  const organizationName = orgRes.rows[0]?.name || 'OverB2B';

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
    <ClientProvider scope={session.organizationId + '-' + session.userId}>
      <AppShell
        user={{
          name: session.name,
          email: session.email,
          organizationName,
          linkedToOverRoi: Boolean(session.overroiSub),
        }}
        idUrl={cfg.idUrl}
      >
        {children}
      </AppShell>
      {assistOrigin ? <OverAssistLoader origin={assistOrigin} /> : null}
    </ClientProvider>
  );
}
