import { redirect } from 'next/navigation';
import { query } from '@overb2b/core';
import { getVerifiedSession } from '@/lib/auth';
import { ClientProvider } from '@/components/ClientContext';
import { AppShell } from '@/components/AppShell';

export const dynamic = 'force-dynamic';

export default async function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getVerifiedSession();
  if (!session) {
    redirect('/login');
  }

  const orgRes = await query<{ name: string }>(
    `select name from organizations where id = $1`,
    [session.organizationId],
  );
  const organizationName = orgRes.rows[0]?.name || 'OverB2B';

  return (
    <ClientProvider>
      <AppShell
        user={{
          name: session.name,
          email: session.email,
          organizationName,
          linkedToOverRoi: Boolean(session.overroiSub),
        }}
      >
        {children}
      </AppShell>
    </ClientProvider>
  );
}
