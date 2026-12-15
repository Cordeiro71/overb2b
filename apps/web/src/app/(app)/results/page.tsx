'use client';
import { useClientScope } from '@/components/ClientContext';
import Indicators from '../dashboard/Indicators';
import Results from '@/components/commercial/Results';
import { useState } from 'react';
export default function Page() {
  const { selectedClientId: id } = useClientScope();
  const [days, period] = useState(30);
  const tabs = {
    overview: 'Visão geral',
    recovery: 'Recuperação',
    origins: 'Origens',
    revenue: 'Receita',
    sending: 'Envios',
  };
  const [mode, set] = useState('overview');
  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="page-title">Resultados</h1>
        {(mode === 'overview' || mode === 'sending') && (
          <select
            className="text-sm border border-rule px-3 py-2"
            aria-label="Período dos indicadores"
            value={days}
            onChange={(e) => period(+e.target.value)}
          >
            {[7, 14, 30, 90].map((n) => (
              <option value={n} key={n}>
                Últimos {n} dias
              </option>
            ))}
          </select>
        )}
      </header>
      <nav className="section-nav" aria-label="Relatórios">
        {Object.entries(tabs).map(([k, v]) => (
          <button key={k} aria-pressed={k === mode} onClick={() => set(k)}>
            {v}
          </button>
        ))}
      </nav>
      {mode === 'overview' || mode === 'sending' ? (
        <Indicators days={days} sending={mode === 'sending'} key={id} />
      ) : (
        <Results client={id} mode={mode} />
      )}
    </div>
  );
}
