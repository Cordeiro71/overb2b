'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui';
import { send, useData, useSettled } from '@/lib/data';

type Contact = {
  id: string;
  status: string;
  current_step: number;
  next_send_at: string;
  last_sent_at: string | null;
  last_error: string | null;
  email: string;
  company: string | null;
  name: string;
  mailbox: string | null;
  thread_id: string | null;
};
const labels: Record<string, string> = {
  queued: 'Na fila',
  in_progress: 'Em sequência',
  completed: 'Sequência concluída',
  replied: 'Respondeu',
  bounced: 'Devolvido',
  unsubscribed: 'Descadastrado',
  paused: 'Pausado',
};
const moment = (s: string) =>
  new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function Contacts({
  id,
  canManage,
  changed,
}: {
  id: string;
  canManage: boolean;
  changed: () => void;
}) {
  const [status, filter] = useState('');
  const [text, type] = useState('');
  const [page, turn] = useState(1);
  const search = useSettled(text.trim());
  const [picked, pick] = useState<string[]>([]);
  const [notice, say] = useState('');
  const [busy, wait] = useState(false);
  useEffect(() => {
    turn(1);
    pick([]);
  }, [status, search]);
  const { data, error, reload } = useData<{ contacts: Contact[]; more: boolean }>(
    `/api/campaigns/${id}/contacts?page=${page}&status=${status}&q=${encodeURIComponent(search)}`,
  );
  async function change(action: 'pause' | 'resume') {
    wait(true);
    say('');
    try {
      const { changed: n } = await send<{ changed: number }>(`/api/campaigns/${id}/contacts`, 'POST', {
        action,
        ids: picked,
      });
      say(
        n
          ? `${n} ${n === 1 ? 'contato' : 'contatos'} ${action === 'pause' ? 'em pausa' : 'de volta à fila'}.`
          : 'Nenhum dos contatos selecionados permite esta mudança.',
      );
      pick([]);
      await reload();
      changed();
    } catch (e) {
      say((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <input
          type="search"
          aria-label="Buscar contatos da campanha"
          placeholder="E-mail ou empresa"
          className="border border-line bg-white px-3 py-2 text-sm w-64 max-w-full"
          value={text}
          onChange={(e) => type(e.target.value)}
        />
        <select
          aria-label="Situação"
          className="border border-line bg-white px-3 py-2 text-sm"
          value={status}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">Todas as situações</option>
          {Object.entries(labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {canManage && picked.length > 0 && (
          <div className="flex flex-wrap gap-2 items-center text-sm">
            <span>
              {picked.length} {picked.length === 1 ? 'selecionado' : 'selecionados'}
            </span>
            <button className="btn secondary" disabled={busy} onClick={() => change('pause')}>
              Pausar
            </button>
            <button className="btn secondary" disabled={busy} onClick={() => change('resume')}>
              Retomar
            </button>
          </div>
        )}
      </div>
      {notice && (
        <p role="status" className="text-sm text-copy">
          {notice}
        </p>
      )}
      {error && (
        <button className="text-sm text-danger" onClick={reload}>
          {error}
        </button>
      )}
      {!data && !error && <p className="text-sm text-muted">Carregando contatos…</p>}
      {data && (
        <div className="data-table">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-canvas text-xs font-semibold uppercase text-muted">
              <tr>
                <th className="px-5 py-3">Contato</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3">Último envio</th>
                <th className="px-4 py-3">Próximo passo</th>
                <th className="px-4 py-3">Caixa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.contacts.map((c) => (
                <tr key={c.id}>
                  <td data-label="Contato" className="px-5 py-3">
                    <label className="flex items-start gap-3">
                      {canManage && (
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={'Selecionar ' + c.email}
                          checked={picked.includes(c.id)}
                          onChange={() =>
                            pick(
                              picked.includes(c.id)
                                ? picked.filter((x) => x !== c.id)
                                : [...picked, c.id],
                            )
                          }
                        />
                      )}
                      <span className="min-w-0 break-words">
                        <span className="font-semibold">{c.name || c.email}</span>
                        <span className="block text-xs text-muted">
                          {[c.name && c.email, c.company].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </label>
                  </td>
                  <td data-label="Situação" className="px-4 py-3">
                    <Badge
                      variant={
                        c.status === 'replied'
                          ? 'success'
                          : ['bounced', 'unsubscribed'].includes(c.status)
                            ? 'danger'
                            : c.status === 'paused'
                              ? 'warning'
                              : 'neutral'
                      }
                    >
                      {labels[c.status] || c.status}
                    </Badge>
                    {c.last_error && <p className="mt-1 max-w-xs text-xs text-warning">{c.last_error}</p>}
                  </td>
                  <td data-label="Último envio" className="px-4 py-3 text-xs">
                    {c.last_sent_at ? moment(c.last_sent_at) : '—'}
                    {c.thread_id && (
                      <Link className="block text-accent" href={'/unibox?threadId=' + c.thread_id}>
                        Abrir conversa
                      </Link>
                    )}
                  </td>
                  <td data-label="Próximo passo" className="px-4 py-3 text-xs">
                    {['queued', 'in_progress'].includes(c.status)
                      ? `Etapa ${c.current_step} · ${moment(c.next_send_at)}`
                      : '—'}
                  </td>
                  <td data-label="Caixa" className="px-4 py-3 text-xs break-all">
                    {c.mailbox || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.contacts.length && (
            <p className="p-8 text-center text-sm text-muted">
              {status || search ? 'Nenhum contato com este filtro.' : 'Nenhum contato inscrito.'}
            </p>
          )}
        </div>
      )}
      {data && (page > 1 || data.more) && (
        <div className="flex justify-between items-center text-sm">
          <button className="btn secondary" disabled={page === 1} onClick={() => turn(page - 1)}>
            Anterior
          </button>
          <span>Página {page}</span>
          <button className="btn secondary" disabled={!data.more} onClick={() => turn(page + 1)}>
            Próxima
          </button>
        </div>
      )}
    </section>
  );
}
