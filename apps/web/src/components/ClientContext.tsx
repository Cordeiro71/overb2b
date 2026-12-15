'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';

export interface ClientOption {
  id: string;
  name: string;
  company_domain: string | null;
  icp_profile: string;
  status: string;
}

interface ClientContextValue {
  clients: ClientOption[];
  selectedClientId: string;
  setSelectedClientId: (id: string) => void;
  refreshClients: () => Promise<void>;
}

const ClientContext = createContext<ClientContextValue>({
  clients: [],
  selectedClientId: '',
  setSelectedClientId: () => {},
  refreshClients: async () => {},
});

export function ClientProvider({ children }: { children: React.ReactNode }) {
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>('');

  const refreshClients = useCallback(async () => {
    try {
      const res = await fetch('/api/clients');
      if (res.ok) {
        const data = (await res.json()) as { clients: ClientOption[] };
        setClients(data.clients || []);
      }
    } catch {
      // Ignore network hiccup
    }
  }, []);

  useEffect(() => {
    refreshClients();
  }, [refreshClients]);

  return (
    <ClientContext.Provider
      value={{ clients, selectedClientId, setSelectedClientId, refreshClients }}
    >
      {children}
    </ClientContext.Provider>
  );
}

export function useClientScope() {
  return useContext(ClientContext);
}
