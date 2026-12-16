'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';

import type { ClientOption } from '@/lib/client-options';

type QueuePositions = Map<string, { tab: string; filter: string; position: number }>;
interface ClientContextValue {
  ready: boolean;
  /** Administrators change structure, credentials and sending. Members work the conversations. */
  canManage: boolean;
  rememberView: React.MutableRefObject<QueuePositions>;
  clients: ClientOption[];
  selectedClientId: string;
  setSelectedClientId: (id: string) => void;
  refreshClients: () => Promise<void>;
}

const ClientContext = createContext<ClientContextValue>({
  ready: false,
  canManage: false,
  rememberView: { current: new Map() },
  clients: [],
  selectedClientId: '',
  setSelectedClientId: () => {},
  refreshClients: async () => {},
});

export function ClientProvider({
  children,
  scope,
  canManage,
  initialClients,
}: {
  canManage: boolean;
  children: React.ReactNode;
  scope: string;
  initialClients: ClientOption[];
}) {
  const rememberView = React.useRef<QueuePositions>(new Map());
  const [clients, setClients] = useState(initialClients);
  const [selectedClientId, select] = useState('');
  const [ready, mark] = useState(false);
  const key = 'overb2b-scope-' + scope;
  const setSelectedClientId = useCallback(
    (id: string) => {
      select(id);
      try {
        sessionStorage.setItem(key, id);
      } catch {}
    },
    [key],
  );

  const restore = useCallback(
    (options: ClientOption[]) => {
      let id = '';
      try {
        id = sessionStorage.getItem(key) || '';
      } catch {}
      setSelectedClientId(options.some((c) => c.id === id) ? id : '');
    },
    [key, setSelectedClientId],
  );

  useEffect(() => {
    setClients(initialClients);
    restore(initialClients);
    mark(true);
  }, [initialClients, restore]);

  const refreshClients = useCallback(async () => {
    try {
      const res = await fetch('/api/clients?view=options');
      if (!res.ok) return;
      const { clients }: { clients: ClientOption[] } = await res.json();
      setClients(clients);
      restore(clients);
    } catch {
      // Preserve the previous options if the refresh fails.
    }
  }, [restore]);

  return (
    <ClientContext.Provider
      value={{
        ready,
        canManage,
        rememberView,
        clients,
        selectedClientId,
        setSelectedClientId,
        refreshClients,
      }}
    >
      {children}
    </ClientContext.Provider>
  );
}

export function useClientScope() {
  return useContext(ClientContext);
}
