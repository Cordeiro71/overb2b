'use client';
import { useClientScope } from '@/components/ClientContext';
import { ClientNav } from '@/components/SectionNav';
import { Preferences } from '@/components/commercial/Radar';
import { ChooseClient } from '@/components/commercial/common';
import { useEffect, useState } from 'react';
export default function Page() {
  const { selectedClientId: id, clients, setSelectedClientId } = useClientScope();
  const [target, set] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const client = params.get('client');
    if (params.has('connect') && clients.some((c) => c.id === client)) {
      setSelectedClientId(client!);
      set(client + '-' + params.get('connect'));
      history.replaceState(null, '', location.pathname);
    }
  }, [clients, setSelectedClientId]);
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="page-title">Cliente</h1>
      <ClientNav />
      {id ? (
        <Preferences
          key={id + target}
          client={id}
          initial={target.startsWith(id + '-') ? target.slice(id.length + 1) : ''}
        />
      ) : (
        <ChooseClient />
      )}
    </div>
  );
}
