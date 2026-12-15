'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Modal } from '@/components/ui';

interface ReturnsData {
  suggested?: string;
  owner: string;
  owners: { id: string; name: string }[];
  items: { id: string; name: string; due_at: string; action: string }[];
}

function localTime(at?: string) {
  const d = at ? new Date(at) : new Date();
  if (!at) {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  }
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function Returns({ threadId, refresh }: { threadId: string; refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ReturnsData>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const key = useRef('');
  const url = '/api/unibox/' + threadId + '/commitments';
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error();
        setData(await res.json());
      } catch {
        if (!signal?.aborted) setError('Não foi possível consultar os retornos.');
      }
    },
    [url],
  );

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError('');
    setData(undefined);
    key.current = crypto.randomUUID();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, open]);

  async function save(body: object): Promise<void> {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const info = await response.json();
        if (info.conflict && confirm(info.error)) return await save({ ...body, confirmConflict: true });
        setError(info.error || 'Confira os dados do retorno.');
        return;
      }
      setOpen(false);
      await refresh();
    } catch {
      setError('Não foi possível confirmar. Tente novamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-1 border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-soft"
        onClick={() => setOpen(true)}
      >
        <CalendarClock size={14} /> Retornos
      </button>
      <Modal
        open={open}
        onClose={() => !saving && setOpen(false)}
        title="Retornos"
        subtitle="Organize o próximo contato. Nenhuma mensagem será enviada."
      >
        {error && (
          <p role="alert" className="mb-3 text-sm text-danger">
            {error}
          </p>
        )}
        {!data && !error && <p role="status">Carregando…</p>}
        {data && (
          <>
            {data.items.map((item) => (
              <div key={item.id} className="mb-4 border-b border-line pb-4 text-sm">
                <p className="font-semibold break-words">{item.action}</p>
                <p className="text-muted">
                  {item.name} ·{' '}
                  {new Date(item.due_at).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </p>
                <div className="mt-2 flex gap-4 text-xs font-semibold">
                  <button
                    className="text-accent"
                    disabled={saving}
                    onClick={() => save({ kind: 'close', id: item.id, status: 'done' })}
                  >
                    Concluir
                  </button>
                  <button
                    className="text-muted"
                    disabled={saving}
                    onClick={() => save({ kind: 'close', id: item.id, status: 'cancelled' })}
                  >
                    Cancelar retorno
                  </button>
                </div>
              </div>
            ))}
            <form
              className="grid gap-4 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                void save({
                  kind: 'create',
                  key: key.current,
                  action: fields.get('action'),
                  owner: fields.get('owner'),
                  dueAt: new Date(String(fields.get('due'))).toISOString(),
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                });
              }}
            >
              <label className="grid gap-1.5">
                Próxima ação
                <input
                  className="border border-line px-3 py-2"
                  name="action"
                  maxLength={240}
                  required
                  placeholder="Retomar a proposta"
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1.5">
                  {data.suggested ? 'Sugestão da conversa' : 'Lembrete interno'} ·{' '}
                  {Intl.DateTimeFormat().resolvedOptions().timeZone}
                  <input
                    className="w-full min-w-0 border border-line px-2 py-2"
                    name="due"
                    defaultValue={localTime(data.suggested)}
                    type="datetime-local"
                    required
                  />
                </label>
                <label className="grid min-w-0 gap-1.5">
                  Responsável
                  <select
                    name="owner"
                    required
                    className="border border-line px-2 py-2"
                    defaultValue={data.owner}
                  >
                    {data.owners.map((owner) => (
                      <option key={owner.id} value={owner.id}>
                        {owner.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button className="btn primary justify-self-end" disabled={saving}>
                {saving ? 'Salvando…' : 'Salvar retorno'}
              </button>
            </form>
          </>
        )}
      </Modal>
    </>
  );
}
