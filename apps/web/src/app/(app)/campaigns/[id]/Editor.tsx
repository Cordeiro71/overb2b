'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { MessageEditor } from '@/components/MessageEditor';
import { MailboxStatusBadge } from '@/components/ui';
import { send } from '@/lib/data';
import { weekdays, type Detail } from './types';

const field = 'mt-1 block w-full border border-rule bg-white px-3 py-2 text-sm';

export function Editor({
  data,
  done,
  cancel,
}: {
  data: Detail;
  done: () => Promise<void>;
  cancel: () => void;
}) {
  const c = data.campaign;
  const [name, setName] = useState(c.name);
  const [steps, setSteps] = useState(
    data.steps.map((s) => ({
      delayDays: s.delay_days,
      subjectTemplate: s.subject_template,
      bodyTemplate: s.body_template,
      isReplyInThread: s.is_reply_in_thread,
    })),
  );
  const [boxes, setBoxes] = useState(data.mailboxes.filter((m) => m.selected).map((m) => m.id));
  const [start, setStart] = useState(c.send_window_start);
  const [end, setEnd] = useState(c.send_window_end);
  const [min, setMin] = useState(c.min_delay_minutes);
  const [max, setMax] = useState(c.max_delay_minutes);
  const [sendDays, setDays] = useState(c.send_days);
  const [daily, setDaily] = useState(c.daily_max_leads);
  const [byProvider, setByProvider] = useState(c.mx_routing_enabled);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const used = data.steps.filter((s) => s.sent + s.unconfirmed > 0).length;
  const patch = (i: number, value: Partial<(typeof steps)[number]>) =>
    setSteps((all) => all.map((s, j) => (j === i ? { ...s, ...value } : s)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    wait(true);
    fail('');
    try {
      await send(`/api/campaigns/${c.id}`, 'PATCH', {
        name,
        steps,
        mailboxIds: boxes,
        sendWindowStart: start,
        sendWindowEnd: end,
        minDelayMinutes: min,
        maxDelayMinutes: max,
        sendDays,
        dailyMaxLeads: daily,
        mxRoutingEnabled: byProvider,
      });
      await done();
    } catch (e) {
      fail((e as Error).message);
      window.scrollTo({ top: 0 });
    } finally {
      wait(false);
    }
  }

  return (
    <form className="space-y-6" onSubmit={save}>
      {error && (
        <p role="alert" className="bg-negative px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}
      <label className="block text-sm max-w-xl">
        Nome da campanha
        <input
          className={field}
          required
          minLength={2}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <section className="sheet space-y-4">
        <div className="flex justify-between items-center gap-3 flex-wrap">
          <h2 className="section-title">Mensagens</h2>
          <button
            type="button"
            className="btn secondary"
            disabled={steps.length >= 15}
            onClick={() =>
              setSteps([
                ...steps,
                {
                  delayDays: 4,
                  subjectTemplate: steps[0]?.subjectTemplate || '',
                  bodyTemplate: '',
                  isReplyInThread: true,
                },
              ])
            }
          >
            <Plus size={15} /> Adicionar etapa
          </button>
        </div>
        {used > 0 && (
          <p className="text-sm text-copy">
            A mudança vale para os próximos envios. Quem já recebeu uma etapa não a recebe de novo.
          </p>
        )}
        {steps.map((s, i) => (
          <div key={i} className="border border-line p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <strong>Etapa {i + 1}</strong>
              {i > 0 && (
                <div className="flex flex-wrap items-center gap-4">
                  <label>
                    Esperar{' '}
                    <input
                      type="number"
                      min={1}
                      max={90}
                      required
                      className="w-16 border border-rule px-2 py-1"
                      value={s.delayDays || ''}
                      onChange={(e) => patch(i, { delayDays: +e.target.value })}
                    />{' '}
                    dias
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={s.isReplyInThread}
                      onChange={(e) => patch(i, { isReplyInThread: e.target.checked })}
                    />{' '}
                    Na mesma conversa
                  </label>
                  {i === steps.length - 1 && i >= used && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={'Excluir etapa ' + (i + 1)}
                      onClick={() => setSteps(steps.slice(0, -1))}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              )}
            </div>
            <MessageEditor
              step={i + 1}
              subject={s.subjectTemplate}
              body={s.bodyTemplate}
              change={(subjectTemplate, bodyTemplate) => patch(i, { subjectTemplate, bodyTemplate })}
            />
          </div>
        ))}
      </section>
      <section className="sheet space-y-4 text-sm">
        <h2 className="section-title">Entrega</h2>
        <div className="grid gap-4 grid-cols-2 md:grid-cols-5 items-end">
          <label>
            Início
            <input
              type="time"
              required
              className={field}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Fim
            <input
              type="time"
              required
              className={field}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
          <label>
            Intervalo mín. (min)
            <input
              type="number"
              min={1}
              max={60}
              required
              className={field}
              value={min || ''}
              onChange={(e) => setMin(+e.target.value)}
            />
          </label>
          <label>
            Intervalo máx. (min)
            <input
              type="number"
              min={2}
              max={120}
              required
              className={field}
              value={max || ''}
              onChange={(e) => setMax(+e.target.value)}
            />
          </label>
          <label>
            Novos contatos por dia
            <input
              type="number"
              min={1}
              max={5000}
              required
              className={field}
              value={daily || ''}
              onChange={(e) => setDaily(+e.target.value)}
            />
          </label>
        </div>
        <fieldset>
          <legend>Dias de envio</legend>
          <div className="flex flex-wrap gap-4 mt-2">
            {weekdays.map((d, i) => (
              <label key={d}>
                <input
                  type="checkbox"
                  checked={sendDays.includes(i + 1)}
                  onChange={(e) =>
                    setDays(
                      e.target.checked
                        ? [...sendDays, i + 1].sort((a, b) => a - b)
                        : sendDays.filter((x) => x !== i + 1),
                    )
                  }
                />{' '}
                {d}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <input type="checkbox" checked={byProvider} onChange={(e) => setByProvider(e.target.checked)} />{' '}
          Preferir caixas do mesmo provedor do contato
        </label>
      </section>
      <section className="sheet space-y-2 text-sm">
        <h2 className="section-title">Remetentes</h2>
        {data.mailboxes.map((m) => (
          <label key={m.id} className="flex flex-wrap items-center gap-3 py-1 break-all">
            <input
              type="checkbox"
              checked={boxes.includes(m.id)}
              onChange={() =>
                setBoxes(boxes.includes(m.id) ? boxes.filter((x) => x !== m.id) : [...boxes, m.id])
              }
            />
            {m.email}
            {!m.client_id && ' · Compartilhada'}
            <MailboxStatusBadge status={m.status} />
          </label>
        ))}
        {!data.mailboxes.length && <p>Conecte uma caixa em Envio para poder ativar.</p>}
      </section>
      <div className="flex gap-3">
        <button className="btn" disabled={busy || !sendDays.length}>
          {busy ? 'Salvando…' : 'Salvar alterações'}
        </button>
        <button type="button" className="btn secondary" onClick={cancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
