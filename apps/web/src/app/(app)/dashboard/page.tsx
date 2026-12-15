'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Plus, Upload } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { AiCategoryBadge, Metric } from '@/components/ui';

interface DashboardData {
  kpis: {
    sent30d: number;
    warmup30d: number;
    replies30d: number;
    interested30d: number;
    bounces30d: number;
    replyRate: number;
    bounceRate: number;
    totalClients: number;
    activeCampaigns: number;
    totalLeads: number;
  };
  mailboxes: {
    total: number;
    activeReady: number;
    warming: number;
    pausedBounce: number;
    avgDnsScore: number;
    dailyCapacity: number;
    sentToday: number;
  };
  chart: Array<{
    stat_date: string;
    day: number;
    emails_sent: number;
    warmup_sent: number;
    replies_received: number;
    bounces: number;
  }>;
  mxBreakdown: Array<{ mx_provider: string; total: number }>;
  hotThreads: Array<{
    id: string;
    contact_email: string;
    contact_name: string | null;
    subject: string;
    ai_category: string;
    ai_summary: string | null;
    client_name: string | null;
    last_message_at: string;
  }>;
}

const number = new Intl.NumberFormat('pt-BR');
const providers: Record<string, string> = {
  google: 'Google Workspace',
  microsoft: 'Microsoft 365',
  other: 'Outros provedores',
  unknown: 'Sem MX',
  zoho: 'Zoho',
};

function Volume({ points }: { points: DashboardData['chart'] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...points.flatMap((p) => [p.emails_sent, p.warmup_sent]));
  const unit = Math.pow(10, Math.floor(Math.log10(max / 4)));
  const step = Math.max(1, Math.ceil(max / 4 / unit) * unit);
  const last = points.length - 1;
  const span = last > 0 ? points[last].day - points[0].day : 0;
  const x = (i: number) => (span ? ((points[i].day - points[0].day) / span) * 100 : 50);
  const y = (value: number) => 100 - (value / (step * 4)) * 100;
  // A missing daily record is not a measurement. Break both lines across gaps.
  const series = (key: 'emails_sent' | 'warmup_sent') =>
    points
      .map((p, i) => {
        const command = i && p.day === points[i - 1].day + 1 ? 'L' : 'M';
        return `${command}${x(i)},${y(p[key])}`;
      })
      .join(' ');
  const labelVisible = (i: number, limit: number) => {
    if (i === last || i === 0) return true;
    const interval = Math.ceil((span + 1) / limit);
    return (
      (points[i].day - points[0].day) % interval === 0 && points[last].day - points[i].day >= interval
    );
  };
  const period = points.length
    ? last
      ? `${points[0].stat_date} a ${points[last].stat_date}`
      : points[0].stat_date
    : 'Últimos 14 dias';
  const focus = active === null ? undefined : points[active];
  return (
    <section className="volume">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h2 className="section-title">Volume de envios</h2>
          <p className="text-muted text-xs mt-1">{period}</p>
        </div>
        <div className="legend">
          <span>Prospecção</span>
          <span>Warmup</span>
        </div>
      </div>
      {!points.length ? (
        <div className="empty-chart">
          <p>Os envios diários aparecerão aqui.</p>
          <Link href="/campaigns/new">
            Criar campanha <ArrowUpRight size={15} />
          </Link>
        </div>
      ) : (
        <div
          className="plot"
          role="group"
          aria-label="Envios por dia"
          onPointerLeave={() => setActive(null)}
        >
          {[4, 3, 2, 1, 0].map((tick) => (
            <div className="gridline" key={tick} style={{ top: 25 * (4 - tick) + '%' }}>
              <span>{number.format(tick * step)}</span>
            </div>
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={series('warmup_sent')} stroke="#777" strokeWidth="1.6" strokeDasharray="5 4" />
            <path d={series('emails_sent')} stroke="var(--accent)" strokeWidth="2.5" />
          </svg>
          {points.map((p, i) => (
            <React.Fragment key={p.stat_date}>
              <button
                className="sample"
                style={{ left: x(i) + '%', width: 100 / Math.max(1, span) + '%' }}
                aria-label={`${p.stat_date}, ${p.emails_sent} envios, ${p.warmup_sent} de warmup, ${p.replies_received} respostas, ${p.bounces} bounces`}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onPointerEnter={() => setActive(i)}
                onClick={() => setActive(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setActive(null);
                }}
              >
                <i style={{ top: y(p.warmup_sent) + '%' }} />
                <i style={{ top: y(p.emails_sent) + '%' }} />
              </button>
              {labelVisible(i, 8) && (
                <span
                  className={labelVisible(i, 4) ? 'date' : 'date extra'}
                  style={{ left: x(i) + '%' }}
                >
                  {p.stat_date}
                </span>
              )}
            </React.Fragment>
          ))}
          {focus && active !== null && (
            <div className="probe" style={{ left: x(active) + '%' }}>
              <div role="tooltip" style={x(active) > 50 ? { right: 6 } : { left: 6 }}>
                <b>{focus.stat_date}</b>
                <p>
                  Prospecção <span>{focus.emails_sent}</span>
                </p>
                <p>
                  Warmup <span>{focus.warmup_sent}</span>
                </p>
                <p>
                  Respostas <span>{focus.replies_received}</span>
                </p>
                <p>
                  Bounces <span>{focus.bounces}</span>
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function DashboardPage() {
  const { selectedClientId } = useClientScope();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(false);
    const qs = selectedClientId ? `?clientId=${selectedClientId}` : '';
    fetch(`/api/dashboard${qs}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((d) => {
        if (!controller.signal.aborted) setData(d);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [selectedClientId, attempt]);

  if (error)
    return (
      <div role="alert">
        Não foi possível carregar os indicadores.{' '}
        <button className="underline" onClick={() => setAttempt((a) => a + 1)}>
          Tentar de novo
        </button>
      </div>
    );
  if (!data)
    return (
      <div role="status" className="space-y-8 animate-pulse">
        <span className="sr-only">Carregando painel…</span>
        <div className="h-10 w-48 bg-soft" />
        <div className="h-36 bg-soft" />
        <div className="h-64 bg-soft" />
      </div>
    );

  const { kpis, mailboxes: boxes, mxBreakdown, hotThreads } = data;
  const total = mxBreakdown.reduce((n, p) => n + p.total, 0);

  return (
    <div className="dashboard">
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div>
          <h1 className="page-title">Visão geral</h1>
          <p className="text-sm text-muted">
            Últimos 30 dias
            {!selectedClientId && (
              <>
                {' '}
                · {kpis.totalClients} {kpis.totalClients === 1 ? 'cliente' : 'clientes'} ·{' '}
                {kpis.activeCampaigns}{' '}
                {kpis.activeCampaigns === 1 ? 'campanha ativa' : 'campanhas ativas'}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="btn secondary" href="/leads?import=1">
            <Upload /> Importar leads
          </Link>
          <Link className="btn" href="/automations?new=1">
            <Plus /> Novo fluxo
          </Link>
        </div>
      </div>

      <section className="metrics" aria-label="Indicadores dos últimos 30 dias">
        <Metric
          label="E-mails enviados"
          value={number.format(kpis.sent30d)}
          sublabel={`+${number.format(kpis.warmup30d)} de warmup`}
        />
        <Metric
          label="Taxa de resposta"
          value={number.format(kpis.replyRate) + '%'}
          tone={kpis.replyRate ? 'success' : 'default'}
          sublabel={`${kpis.replies30d} ${kpis.replies30d === 1 ? 'resposta' : 'respostas'} · ${kpis.interested30d} ${kpis.interested30d === 1 ? 'interessado' : 'interessados'}`}
        />
        <Metric
          label="Taxa de bounce"
          value={number.format(kpis.bounceRate) + '%'}
          tone={kpis.bounceRate >= 2 ? 'danger' : 'default'}
          sublabel={`${kpis.bounces30d} ${kpis.bounces30d === 1 ? 'devolução' : 'devoluções'} · limite de 2%`}
        />
        <Metric
          label="Caixas disponíveis"
          value={
            <>
              {boxes.activeReady}
              <span> / {boxes.total}</span>
            </>
          }
          sublabel={`${boxes.warming} em warmup · DNS ${boxes.total ? boxes.avgDnsScore + '/100' : '—'}`}
        />
      </section>

      <div className="report">
        <Volume points={data.chart} />
        <section className="providers">
          <h2 className="section-title">Distribuição MX</h2>
          <p className="text-muted text-xs mt-1">{number.format(total)} leads por provedor</p>
          {mxBreakdown.map((item) => {
            const pct = total ? (item.total / total) * 100 : 0;
            return (
              <div key={item.mx_provider} className="distribution">
                <div>
                  {providers[item.mx_provider] || item.mx_provider}
                  <span className="ml-auto tabular-nums text-muted">{number.format(item.total)}</span>
                  <span className="tabular-nums">{Math.round(pct)}%</span>
                </div>
                <div className="track">
                  <div style={{ width: pct + '%' }} />
                </div>
              </div>
            );
          })}
          {!total && (
            <p className="text-muted text-sm mt-6">
              Importe leads para identificar seus provedores de e-mail.
            </p>
          )}
          <Link href="/leads">
            Ver leads <ArrowUpRight size={15} />
          </Link>
        </section>
      </div>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="section-title">Respostas de interesse</h2>
          <Link href="/unibox">
            Abrir Unibox <ArrowUpRight size={15} />
          </Link>
        </div>
        {!hotThreads.length && (
          <p className="text-sm text-muted">
            Quando um lead mostrar interesse ou pedir informações, a conversa aparecerá aqui.
          </p>
        )}
        {hotThreads.map((t) => (
          <Link className="reply-row" key={t.id} href={`/unibox?threadId=${t.id}`}>
            <div className="min-w-0">
              <p className="truncate font-semibold">{t.contact_name || t.contact_email}</p>
              <p className="text-xs text-muted truncate">{t.client_name}</p>
            </div>
            <p className="truncate text-copy">{t.ai_summary || t.subject}</p>
            <AiCategoryBadge category={t.ai_category} />
            <span>
              Responder <ArrowUpRight size={15} />
            </span>
          </Link>
        ))}
      </section>
      <div className="capacity">
        <p>
          Envios de hoje{' '}
          <span className="tabular-nums">
            {boxes.sentToday} / {boxes.dailyCapacity}
          </span>
        </p>
        <Link href="/mailboxes?connect=1">
          <Plus size={15} /> Conectar caixa
        </Link>
      </div>
    </div>
  );
}
