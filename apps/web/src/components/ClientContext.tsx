'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';

export interface ClientOption {
  id: string;
  name: string;
  company_domain: string | null;
  icp_profile: string;
  status: string;
}

type QueuePositions = Map<string, { tab: string; filter: string; position: number }>;
interface ClientContextValue {
  rememberView: React.MutableRefObject<QueuePositions>;
  clients: ClientOption[];
  selectedClientId: string;
  setSelectedClientId: (id: string) => void;
  refreshClients: () => Promise<void>;
}

const ClientContext = createContext<ClientContextValue>({
  rememberView: { current: new Map() },
  clients: [],
  selectedClientId: '',
  setSelectedClientId: () => {},
  refreshClients: async () => {},
});

export function ClientProvider({ children, scope }: { children: React.ReactNode; scope: string }) {
  const rememberView = React.useRef<QueuePositions>(new Map());
  const [clients, setClients] = useState<ClientOption[]>([]);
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

  const refreshClients = useCallback(async () => {
    try {
      const res = await fetch('/api/clients');
      if (res.ok) {
        const data = (await res.json()) as { clients: ClientOption[] };
        setClients(data.clients || []);
        let id = '';
        try {
          id = sessionStorage.getItem(key) || '';
        } catch {}
        setSelectedClientId(data.clients?.some((c) => c.id === id) ? id : '');
      }
    } catch {
      // Ignore network hiccup
    } finally {
      mark(true);
    }
  }, [key, setSelectedClientId]);

  useEffect(() => {
    refreshClients();
  }, [refreshClients]);

  return (
    <ClientContext.Provider
      value={{ rememberView, clients, selectedClientId, setSelectedClientId, refreshClients }}
    >
      {ready ? (
        children
      ) : (
        <p role="status" className="p-8 text-sm">
          Carregando clientes…
        </p>
      )}
    </ClientContext.Provider>
  );
}

export function useClientScope() {
  return useContext(ClientContext);
}
