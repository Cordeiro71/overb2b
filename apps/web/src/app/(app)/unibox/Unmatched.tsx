'use client';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { send, useData } from '@/lib/data';

type Item = {
  mailbox_id: string;
  source_key: string;
  from_email: string | null;
  subject: string | null;
  received_at: string;
  mailbox: string;
};

/** Replies that could belong to more than one conversation, or came from an unknown address of a known company. */
export function Unmatched({
  client,
  total,
  changed,
}: {
  client: string;
  total: number;
  changed: () => void;
}) {
  const [open, show] = useState(false);
  const [error, fail] = useState('');
  const {
    data,
    error: failed,
    reload,
  } = useData<{ items: Item[] }>(
    open ? '/api/unibox/unmatched' + (client ? '?clientId=' + client : '') : null,
  );
  if (!total && !open) return null;
  return (
    <>
      <button className="notice-link" onClick={() => show(true)}>
        {total} {total === 1 ? 'mensagem não associada' : 'mensagens não associadas'}
      </button>
      <Modal
        open={open}
        onClose={() => show(false)}
        title="Mensagens não associadas"
        subtitle="Chegaram às suas caixas, mas não foi possível saber a qual conversa pertencem. Leia e responda na caixa de origem."
      >
        {(error || failed) && (
          <p role="alert" className="mb-3 text-sm text-danger">
            {error || failed}
          </p>
        )}
        {!data && !failed && <p className="text-sm text-muted">Carregando…</p>}
        {data && !data.items.length && <p className="text-sm text-muted">Tudo conferido.</p>}
        <ul className="divide-y divide-line text-sm">
          {data?.items.map((i) => (
            <li key={i.mailbox_id + i.source_key} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0 break-words">
                <p className="font-semibold">{i.from_email || 'Remetente não identificado'}</p>
                <p className="text-copy">{i.subject}</p>
                <p className="text-xs text-muted mt-1">
                  {new Date(i.received_at).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}{' '}
                  · em {i.mailbox}
                </p>
              </div>
              <button
                className="shrink-0 text-accent font-medium py-1"
                onClick={async () => {
                  fail('');
                  try {
                    await send('/api/unibox/unmatched', 'POST', {
                      mailbox: i.mailbox_id,
                      key: i.source_key,
                    });
                    await reload();
                    changed();
                  } catch (e) {
                    fail((e as Error).message);
                  }
                }}
              >
                Já conferi
              </button>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
