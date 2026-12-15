'use client';

import React, { useEffect, useState } from 'react';
import { Flame, Globe2, Layers, ShieldCheck } from 'lucide-react';
import { Badge, KpiCard, MailboxStatusBadge } from '@/components/ui';

interface WarmupData {
  strategy: 'native_pool' | 'hybrid' | 'external_only';
  networkPool: {
    totalMailboxes: number;
    uniqueDomains: number;
    seedMailboxes: number;
  };
  mailboxes: Array<{
    id: string;
    email: string;
    domain: string;
    provider: string;
    status: string;
    warmup_enabled: boolean;
    warmup_mode: string;
    warmup_days: number;
    warmup_daily_target: number;
    warmup_sent_today: number;
    warmup_score: string;
    is_seed_pool: boolean;
    dns_score: number;
    client_name: string | null;
  }>;
  logs: Array<{
    id: string;
    from_email: string;
    to_email: string;
    subject: string;
    status: string;
    error_message: string | null;
    created_at: string;
  }>;
}

export default function WarmupPage() {
  const [data, setData] = useState<WarmupData | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    const res = await fetch('/api/warmup');
    const json = (await res.json()) as WarmupData;
    setData(json);
  }

  useEffect(() => {
    load();
  }, []);

  async function updateStrategy(strategy: WarmupData['strategy']) {
    setSaving(true);
    try {
      await fetch('/api/warmup', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warmupStrategy: strategy }),
      });
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function toggleMailboxWarmup(id: string, current: boolean) {
    await fetch(`/api/mailboxes/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ warmupEnabled: !current }),
    });
    await load();
  }

  if (!data) {
    return <div className="h-48 animate-pulse rounded-xl bg-slate-200" />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Central de Aquecimento (Warmup)
        </h1>
        <p className="text-sm text-slate-500">
          Alterne entre Pool Nativo do OverB2B (cross-domain/cross-tenant) e modo Híbrido (Fase 1 com ponte externa).
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label="Caixas no Pool Nativo"
          value={data.networkPool.totalMailboxes}
          sublabel={`${data.networkPool.seedMailboxes} contas semente dedicadas`}
          icon={<Flame className="h-5 w-5" />}
          tone="warning"
        />
        <KpiCard
          label="Domínios Distintos no Pool"
          value={data.networkPool.uniqueDomains}
          sublabel="Pareamento obrigatório cross-domain"
          icon={<Globe2 className="h-5 w-5" />}
        />
        <KpiCard
          label="Estratégia Ativa"
          value={
            data.strategy === 'hybrid'
              ? 'Híbrida (Recomendada)'
              : data.strategy === 'native_pool'
                ? 'Pool Nativo 100%'
                : 'Externo (API)'
          }
          sublabel="Ajuste conforme o tamanho da base"
          icon={<Layers className="h-5 w-5" />}
          tone="success"
        />
      </div>

      {/* Strategy selector */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Modo de Operação do Warmup</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            {
              id: 'hybrid' as const,
              title: 'Híbrido (Fase 1 → SaaS)',
              desc: 'Permite combinar ponte externa (Instantly API) nas caixas críticas enquanto o pool nativo ganha volume.',
            },
            {
              id: 'native_pool' as const,
              title: 'Pool Nativo OverB2B (Custo $0)',
              desc: 'Caixas de clientes/domínios diferentes trocam e-mails naturais e resgatam mensagens do Spam via IMAP.',
            },
            {
              id: 'external_only' as const,
              title: 'Apenas Ponte Externa',
              desc: 'Desliga o disparo nativo de warmup e delega 100% para sua conta externa conectada.',
            },
          ].map((opt) => (
            <button
              key={opt.id}
              disabled={saving}
              onClick={() => updateStrategy(opt.id)}
              className={`rounded-xl border p-4 text-left transition ${
                data.strategy === opt.id
                  ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-600'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <p className="text-sm font-bold text-slate-900">{opt.title}</p>
              <p className="mt-1 text-xs text-slate-600">{opt.desc}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Ramp progress table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Progresso de Ramp-Up por Caixa</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Caixa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Curva (14 dias)</th>
                <th className="px-4 py-3">Hoje / Meta</th>
                <th className="px-4 py-3">Score</th>
                <th className="px-5 py-3 text-right">Warmup</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.mailboxes.map((m) => {
                const pct = Math.min(100, Math.round((m.warmup_days / 14) * 100));
                return (
                  <tr key={m.id}>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{m.email}</p>
                      <p className="text-xs text-slate-500">
                        {m.client_name || 'Pool Semente'} • Modo: {m.warmup_mode}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <MailboxStatusBadge status={m.status} />
                    </td>
                    <td className="px-4 py-3.5 w-52">
                      <div className="flex justify-between text-xs text-slate-600 mb-1">
                        <span>Dia {m.warmup_days}</span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${
                            pct >= 100 ? 'bg-emerald-500' : 'bg-amber-400'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3.5 tabular-nums text-xs font-semibold text-slate-800">
                      {m.warmup_sent_today} / {m.warmup_daily_target}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5" /> {m.warmup_score}%
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        onClick={() => toggleMailboxWarmup(m.id, m.warmup_enabled)}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                          m.warmup_enabled
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                        }`}
                      >
                        {m.warmup_enabled ? 'Ligado' : 'Pausado'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Warmup Logs */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Últimas Trocas do Pool Nativo
        </h2>
        {data.logs.length === 0 ? (
          <p className="text-xs text-slate-400">
            Nenhum evento de warmup nativo ainda. Conecte pelo menos 2 caixas em domínios diferentes para o worker iniciar as trocas automaticamente.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {data.logs.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-semibold text-slate-800">{l.from_email}</span>
                  <span className="mx-1.5 text-slate-400">→</span>
                  <span className="font-semibold text-slate-800">{l.to_email}</span>
                  <span className="ml-2 text-slate-500">“{l.subject}”</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      l.status === 'rescued_from_spam'
                        ? 'success'
                        : l.status === 'failed'
                          ? 'danger'
                          : 'info'
                    }
                  >
                    {l.status}
                  </Badge>
                  <span className="text-slate-400">
                    {new Date(l.created_at).toLocaleTimeString('pt-BR')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
