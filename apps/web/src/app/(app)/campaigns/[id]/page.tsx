'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Pause, Play, UserPlus } from 'lucide-react';
import { Review } from '@/components/commercial/Review';
import { Badge, MailboxStatusBadge, Metric, Modal } from '@/components/ui';
import { send, useData } from '@/lib/data';
import { Contacts } from './Contacts';
import { Editor } from './Editor';
import { weekdays, type Detail } from './types';

const states: Record<string, { label: string; variant: 'success' | 'warning' | 'neutral' }> = {
  active: { label: 'Ativa', variant: 'success' },
  paused: { label: 'Pausada', variant: 'warning' },
  draft: { label: 'Rascunho', variant: 'neutral' },
  completed: { label: 'Encerrada', variant: 'neutral' },
};

function Overview({ data, contacts }: { data: Detail; contacts: () => void }) {
  const c = data.campaign;
  const count = (...statuses: string[]) =>
    data.totals.filter((t) => statuses.includes(t.status)).reduce((n, t) => n + t.total, 0);
  const total = data.totals.reduce((n, t) => n + t.total, 0);
  const warnings = data.totals
    .filter((t) => ['queued', 'in_progress', 'paused'].includes(t.status))
    .reduce((n, t) => n + t.warnings, 0);
  const reached = data.steps[0]?.sent || 0;
  const senders = data.mailboxes.filter((m) => m.selected);
  return (
    <div className="space-y-8">
      <section className="metrics compact" aria-label="Resumo">
        <Metric label="Inscritos" value={total} />
        <Metric label="Receberam a 1ª etapa" value={reached} />
        <Metric
          label="Responderam"
          value={count('replied')}
          tone="success"
          sublabel={
            reached
              ? ((count('replied') / reached) * 100).toFixed(1).replace('.', ',') + '% de quem recebeu'
              : undefined
          }
        />
        <Metric label="Na fila ou em sequência" value={count('queued', 'in_progress')} />
        <Metric
          label="Devolvidos"
          value={count('bounced')}
          tone={count('bounced') ? 'danger' : 'default'}
        />
      </section>
      {warnings > 0 && (
        <p className="text-sm text-warning">
          {warnings} {warnings === 1 ? 'contato tem' : 'contatos têm'} um aviso de envio.{' '}
          <button className="underline" onClick={contacts}>
            Ver contatos
          </button>
        </p>
      )}
      <section>
        <h2 className="section-title mb-3">Etapas</h2>
        <ol className="divide-y divide-line border-y border-line">
          {data.steps.map((s) => (
            <li key={s.step_order} className="grid gap-4 py-5 md:grid-cols-[9rem_1fr_8rem] text-sm">
              <div>
                <strong>Etapa {s.step_order}</strong>
                <p className="text-xs text-muted mt-1">
                  {s.step_order === 1
                    ? 'Primeiro contato'
                    : `Após ${s.delay_days} ${s.delay_days === 1 ? 'dia' : 'dias'}`}
                </p>
              </div>
              <div className="min-w-0 break-words">
                <p className="font-semibold">{s.subject_template}</p>
                <p className="mt-2 whitespace-pre-wrap text-copy">{s.body_template}</p>
              </div>
              <div className="md:text-right">
                <strong className="text-lg tabular-nums">{s.sent}</strong>
                <p className="text-xs text-muted">{s.sent === 1 ? 'envio' : 'envios'}</p>
                {s.unconfirmed > 0 && (
                  <Link href="/mailboxes" className="text-xs text-warning underline">
                    {s.unconfirmed} sem confirmação
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="grid gap-8 md:grid-cols-2 text-sm">
        <div>
          <h2 className="section-title mb-3">Entrega</h2>
          <p>
            {c.send_window_start} às {c.send_window_end} ·{' '}
            {c.send_days.map((d) => weekdays[d - 1]).join(', ')}
          </p>
          <p className="mt-1 text-copy">
            Intervalo de {c.min_delay_minutes} a {c.max_delay_minutes} min por caixa · até{' '}
            {c.daily_max_leads} novos contatos por dia
          </p>
        </div>
        <div>
          <h2 className="section-title mb-3">Remetentes</h2>
          {senders.map((m) => (
            <p key={m.id} className="flex flex-wrap items-center gap-3 py-1 break-all">
              {m.email} <MailboxStatusBadge status={m.status} />
              <span className="text-xs text-muted">
                {m.sent_today}/{m.daily_limit} hoje
              </span>
            </p>
          ))}
          {!senders.length && <p className="text-warning">Nenhuma caixa escolhida.</p>}
        </div>
      </section>
    </div>
  );
}

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useData<Detail>(`/api/campaigns/${id}`, { every: 60_000 });
  const [tab, show] = useState<'overview' | 'contacts'>('overview');
  const [editing, edit] = useState(false);
  const [review, openReview] = useState<{ activate: boolean }>();
  const [notice, say] = useState('');
  const [pausing, confirmPause] = useState(false);

  const back = (
    <Link
      href="/campaigns"
      aria-label="Voltar às campanhas"
      className="icon-button border border-line shrink-0"
    >
      <ArrowLeft size={16} />
    </Link>
  );
  if (!data)
    return (
      <div className="space-y-5 text-sm">
        {back}
        {error ? (
          <button className="block text-danger" onClick={reload}>
            {error}
          </button>
        ) : (
          <p role="status" className="text-muted">
            Carregando campanha…
          </p>
        )}
      </div>
    );
  const c = data.campaign;
  const state = states[c.status] || states.draft;
  async function pause(then?: () => void) {
    try {
      await send(`/api/campaigns/${id}`, 'PATCH', { status: 'paused' });
      await reload();
      say('Campanha pausada.');
      then?.();
    } catch (e) {
      say((e as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          {back}
          <div className="min-w-0">
            <h1 className="page-title break-words">{c.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted">
              {c.client_name} <Badge variant={state.variant}>{state.label}</Badge>
            </p>
          </div>
        </div>
        {data.canManage && !editing && (
          <div className="flex flex-wrap gap-2">
            <button
              className="btn secondary"
              onClick={() => {
                say('');
                if (c.status === 'active') confirmPause(true);
                else edit(true);
              }}
            >
              Editar
            </button>
            <button className="btn secondary" onClick={() => openReview({ activate: false })}>
              <UserPlus size={15} /> Inscrever contatos
            </button>
            {c.status === 'active' ? (
              <button className="btn" onClick={() => pause()}>
                <Pause size={15} /> Pausar
              </button>
            ) : (
              <button className="btn" onClick={() => openReview({ activate: true })}>
                <Play size={15} /> Revisar e ativar
              </button>
            )}
          </div>
        )}
      </header>
      {notice && (
        <p role="status" className="bg-soft px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      <Modal
        open={pausing}
        onClose={() => confirmPause(false)}
        title="Pausar para editar?"
        maxWidth="max-w-md"
      >
        <div className="space-y-5 text-sm">
          <p>
            Esta campanha está enviando. Os envios param agora e voltam quando você revisar e ativar de
            novo.
          </p>
          <div className="flex justify-end gap-2">
            <button className="btn secondary" onClick={() => confirmPause(false)}>
              Manter ativa
            </button>
            <button
              className="btn"
              onClick={() => {
                confirmPause(false);
                void pause(() => edit(true));
              }}
            >
              Pausar e editar
            </button>
          </div>
        </div>
      </Modal>
      {review && (
        <Review
          campaign={c}
          activate={review.activate}
          close={() => openReview(undefined)}
          done={(n) => {
            say(
              (review.activate ? 'Campanha ativada. ' : '') +
                `${n} ${n === 1 ? 'novo contato inscrito' : 'novos contatos inscritos'}.`,
            );
            openReview(undefined);
            void reload();
          }}
        />
      )}
      {editing ? (
        <Editor
          data={data}
          cancel={() => edit(false)}
          done={async () => {
            await reload();
            edit(false);
            say('Alterações salvas.');
          }}
        />
      ) : (
        <>
          <nav className="section-nav" aria-label="Campanha">
            <button aria-pressed={tab === 'overview'} onClick={() => show('overview')}>
              Desempenho
            </button>
            <button aria-pressed={tab === 'contacts'} onClick={() => show('contacts')}>
              Contatos
            </button>
          </nav>
          {tab === 'contacts' ? (
            <Contacts id={id} canManage={data.canManage} changed={reload} />
          ) : (
            <Overview data={data} contacts={() => show('contacts')} />
          )}
        </>
      )}
    </div>
  );
}
