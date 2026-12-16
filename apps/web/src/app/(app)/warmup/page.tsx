'use client';
import { SendingNav } from '@/components/SectionNav';

import React, { useState } from 'react';
import { send, useData } from '@/lib/data';
import { ShieldCheck } from 'lucide-react';
import { Badge, Metric, MailboxStatusBadge } from '@/components/ui';

interface WarmupData {
  canManage: boolean;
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
    managed: boolean;
    status: string;
    warmup_enabled: boolean;
    warmup_mode: string;
    warmup_state: string | null;
    warmup_days: number;
    warmup_daily_target: number;
    warmup_sent_today: number;
    warmup_score: string | null;
    is_seed_pool: boolean;
    dns_score: number;
    client_name: string | null;
  }>;
  logs: Array<{
    id: string;
    from_email: string;
    to_email: string | null;
    subject: string;
    status: string;
    error_message: string | null;
    created_at: string;
  }>;
}

export default function WarmupPage() {
  const { data, error, reload: load } = useData<WarmupData>('/api/warmup', { every: 60_000 });
  const [saving, setSaving] = useState(false);

  async function updateStrategy(strategy: WarmupData['strategy']) {
    if (
      !data ||
      !data ||
      strategy === data.strategy ||
      !window.confirm(
        'Alterar a estratégia de toda a organização? ' +
          data.mailboxes.filter((m) => m.warmup_enabled && m.warmup_mode === 'native').length +
          ' caixas com aquecimento nativo configurado.',
      )
    )
      return;
    setSaving(true);
    try {
      const result = await fetch('/api/warmup', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warmupStrategy: strategy }),
      });
      if (!result.ok) throw Error();
      await load();
    } catch {
      window.alert('Não foi possível atualizar a estratégia.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleMailboxWarmup(id: string, current: boolean) {
    await send(`/api/mailboxes/${id}`, 'PATCH', { warmupEnabled: !current }).catch((e: Error) =>
      window.alert(e.message),
    );
    await load();
  }

  if (!data && error)
    return (
      <button className="text-sm text-danger" onClick={load}>
        {error}
      </button>
    );
  if (!data) {
    return <div className="h-48 animate-pulse bg-line" />;
  }

  // The exchange between the organization's own mailboxes only matters to who uses it.
  const native =
    data.strategy !== 'hybrid' ||
    data.mailboxes.some((m) => m.warmup_enabled && m.warmup_mode === 'native');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Aquecimento</h1>
        <p className="text-sm text-muted">Toda a organização · {data.mailboxes.length} caixas</p>
      </div>
      <SendingNav />

      {native && (
        <>
          <div className="metrics warmup">
            <Metric
              label="Caixas trocando entre si"
              value={data.networkPool.totalMailboxes}
              sublabel={`${data.networkPool.seedMailboxes} contas semente dedicadas`}
            />
            <Metric
              label="Domínios distintos"
              value={data.networkPool.uniqueDomains}
              sublabel="Contas de domínios diferentes"
            />
            <Metric
              label="Estratégia ativa"
              value={
                data.strategy === 'hybrid'
                  ? 'Por caixa'
                  : data.strategy === 'native_pool'
                    ? 'Só entre as suas caixas'
                    : 'Parada'
              }
              sublabel="Toda a organização"
              tone="success"
            />
          </div>

          {/* Strategy selector */}
          <div className="sheet">
            <h2 className="mb-3 text-sm font-semibold text-ink">Estratégia de aquecimento</h2>
            <div className="grid gap-3 md:grid-cols-3">
              {[
                {
                  id: 'hybrid' as const,
                  title: 'Por caixa',
                  desc: 'Cada caixa segue o modo escolhido nela.',
                },
                {
                  id: 'native_pool' as const,
                  title: 'Só entre as suas caixas',
                  desc: 'As caixas da organização trocam mensagens entre si.',
                },
                {
                  id: 'external_only' as const,
                  title: 'Parada',
                  desc: 'Suspende o aquecimento daqui. Use quando outro serviço já aquece as caixas.',
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  disabled={saving || !data.canManage}
                  aria-pressed={data.strategy === opt.id}
                  onClick={() => updateStrategy(opt.id)}
                  className={`border p-4 text-left transition ${
                    data.strategy === opt.id
                      ? 'border-accent bg-positive/60'
                      : 'border-line hover:bg-soft'
                  }`}
                >
                  <p className="text-sm font-bold text-ink">{opt.title}</p>
                  <p className="mt-1 text-xs text-copy">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Ramp progress table */}
      <div className="data-table">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-sm font-semibold text-ink">Progresso por caixa</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-canvas text-xs font-semibold uppercase text-muted">
              <tr>
                <th className="px-5 py-3">Caixa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Curva (14 dias)</th>
                <th className="px-4 py-3">Hoje / Meta</th>
                <th className="px-4 py-3">Entrada em 14 dias</th>
                <th className="px-5 py-3 text-right">Warmup</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.mailboxes.map((m) => {
                const pct = Math.min(100, Math.round((m.warmup_days / 14) * 100));
                return (
                  <tr key={m.id}>
                    <td data-label="Caixa" className="px-5 py-3.5">
                      <p className="font-semibold text-ink">{m.email}</p>
                      <p className="text-xs text-muted">
                        {m.client_name || 'Todos os clientes'} •{' '}
                        {
                          { external: 'Automático', native: 'Entre as suas caixas', off: 'Desativado' }[
                            m.warmup_mode
                          ]
                        }
                      </p>
                    </td>
                    <td data-label="Status" className="px-4 py-3.5">
                      <MailboxStatusBadge status={m.status} />
                    </td>
                    <td data-label="Curva (14 dias)" className="px-4 py-3.5 w-52">
                      <div className="flex justify-between text-xs text-copy mb-1">
                        <span>Dia {m.warmup_days}</span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-2 w-full bg-soft">
                        <div
                          className={`h-full ${pct >= 100 ? 'bg-accent' : 'bg-warning'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </td>
                    <td
                      data-label="Hoje / Meta"
                      className="px-4 py-3.5 tabular-nums text-xs font-semibold text-ink"
                    >
                      {m.warmup_sent_today} / {m.warmup_daily_target}
                    </td>
                    <td data-label="Entrada em 14 dias" className="px-4 py-3.5">
                      {m.warmup_score === null ? (
                        <span className="text-xs text-muted">
                          {m.warmup_mode === 'external' && !m.warmup_state ? 'Começando' : 'Em medição'}
                        </span>
                      ) : (
                        <span
                          title="Mensagens de aquecimento que chegaram à caixa de entrada"
                          className={
                            'inline-flex items-center gap-1 text-xs font-bold ' +
                            (Number(m.warmup_score) >= 90 ? 'text-accent' : 'text-warning')
                          }
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />{' '}
                          {Number(m.warmup_score).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%
                        </span>
                      )}
                    </td>
                    <td data-label="Warmup" className="px-5 py-3.5 text-right">
                      <button
                        disabled={
                          !data.canManage ||
                          m.managed ||
                          m.warmup_mode === 'off' ||
                          (data.strategy === 'external_only' && m.warmup_mode === 'native')
                        }
                        aria-pressed={
                          m.warmup_enabled &&
                          !(data.strategy === 'external_only' && m.warmup_mode === 'native')
                        }
                        aria-label={`Warmup de ${m.email}`}
                        onClick={() => toggleMailboxWarmup(m.id, m.warmup_enabled)}
                        className={`px-3 py-2 text-xs font-semibold ${
                          m.warmup_enabled
                            ? 'bg-positive text-accent hover:bg-line'
                            : 'bg-soft text-muted hover:bg-line'
                        }`}
                      >
                        {m.warmup_mode === 'off'
                          ? 'Desativado'
                          : data.strategy === 'external_only' && m.warmup_mode === 'native'
                            ? 'Suspenso'
                            : m.warmup_enabled
                              ? 'Ligado'
                              : 'Pausado'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {native && (
        <div className="sheet">
          <h2 className="mb-3 text-sm font-semibold text-ink">Trocas recentes entre as suas caixas</h2>
          {data.logs.length === 0 ? (
            <p className="text-xs text-muted">
              Nenhuma troca ainda. Conecte pelo menos 2 caixas, de preferência em domínios diferentes.
            </p>
          ) : (
            <div className="divide-y divide-line text-xs">
              {data.logs.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <span className="font-semibold text-ink">{l.from_email}</span>
                    <span className="mx-1.5 text-muted">→</span>
                    <span className="font-semibold text-ink">{l.to_email || 'Rede de aquecimento'}</span>
                    <span className="ml-2 text-muted">“{l.subject}”</span>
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
                      {{
                        failed: 'Falhou',
                        sent: 'Enviada',
                        delivered: 'Chegou à entrada',
                        replied: 'Respondida',
                        rescued_from_spam: 'Retirada do spam',
                      }[l.status] || l.status}
                    </Badge>
                    {l.error_message && (
                      <span className="text-danger break-words">{l.error_message}</span>
                    )}
                    <span className="text-muted">
                      {new Date(l.created_at).toLocaleTimeString('pt-BR')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
