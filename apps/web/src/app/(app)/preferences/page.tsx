'use client';
import { useClientScope } from '@/components/ClientContext';
import { ClientNav } from '@/components/SectionNav';
import { Preferences } from '@/components/commercial/Radar';
import { ChooseClient } from '@/components/commercial/common';
import { useEffect, useState } from 'react';
export default function Page() {
  const { selectedClientId: id, clients, setSelectedClientId } = useClientScope();
  const [target, set] = useState('');
  const [problem, warn] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const client = params.get('client');
    const failed = params.get('connect_error');
    if (failed) {
      warn(
        failed === 'indisponivel'
          ? 'Este conector ainda não está disponível.'
          : failed === 'cliente'
            ? 'O cliente desta conexão não está ativo ou seu acesso não permite conectar.'
            : 'A conexão não foi concluída. Tente autorizar de novo.',
      );
      history.replaceState(null, '', location.pathname);
    }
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
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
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
