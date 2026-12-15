import Link from 'next/link';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { useClientScope } from '@/components/ClientContext';
import { response } from './catalog';

type Preview = {
  added: number;
  known: number;
  skipped: number;
  linked: number;
  token: string;
  destination: string;
};
export default function Selection({
  ids,
  municipio,
  clear,
}: {
  ids: string[];
  municipio: string;
  clear: () => void;
}) {
  const { clients, selectedClientId, setSelectedClientId } = useClientScope();
  const [show, toggle] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [done, finish] = useState(false);
  async function send(apply: boolean) {
    if (!selectedClientId || busy) return;
    wait(true);
    fail('');
    try {
      const result = await response('selection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: selectedClientId,
          cnpjs: ids,
          municipio,
          apply,
          token: preview?.token,
        }),
      });
      if (apply) {
        finish(true);
        clear();
        toggle(false);
      } else setPreview(await result.json());
    } catch (e) {
      fail((e as Error).message);
      setPreview(undefined);
    } finally {
      wait(false);
    }
  }
  function close() {
    if (!busy) {
      toggle(false);
      setPreview(undefined);
      fail('');
    }
  }
  if (!ids.length)
    return done ? (
      <p role="status" className="py-3">
        Empresas adicionadas.{' '}
        <Link href="/companies" className="text-accent">
          Ver Radar
        </Link>
      </p>
    ) : null;
  return (
    <div className="sticky top-0 z-10 flex flex-wrap gap-3 items-center py-3 bg-white border-b border-line">
      <button
        className="btn"
        onClick={() => {
          toggle(true);
          finish(false);
          void send(false);
        }}
      >
        Adicionar ao Radar ({ids.length})
      </button>
      <button
        onClick={() => {
          clear();
          finish(false);
        }}
      >
        Limpar seleção
      </button>
      {ids.length === 100 && <span>Limite de 100 por vez</span>}
      <Modal title="Adicionar ao Radar" open={show} onClose={close}>
        {preview ? (
          <div className="space-y-4">
            <p>
              <strong>{preview.destination}</strong> receberá {preview.added}{' '}
              {preview.added === 1 ? 'empresa nova' : 'empresas novas'} no Radar.
            </p>
            <p className="text-muted">
              {preview.known} já no Radar · {preview.skipped} duplicadas ou inválidas · {preview.linked}{' '}
              contatos associados
            </p>
            <p>Nenhuma mensagem será enviada.</p>
            <button disabled={busy || !preview.added} className="btn" onClick={() => send(true)}>
              {busy ? 'Adicionando…' : 'Confirmar inclusão'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <select
              className="w-full border border-rule p-2"
              aria-label="Cliente de destino"
              value={selectedClientId}
              disabled={busy}
              onChange={(e) => {
                setSelectedClientId(e.target.value);
                fail('');
              }}
            >
              <option value="">Escolha o cliente</option>
              {clients
                .filter((c) => c.status === 'active')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            {error && (
              <p role="alert">
                {error}{' '}
                {error.includes('oferta') && (
                  <Link className="text-accent" href="/preferences">
                    Definir oferta
                  </Link>
                )}
              </p>
            )}
            {clients.length ? (
              <button className="btn" disabled={busy || !selectedClientId} onClick={() => send(false)}>
                {busy ? 'Conferindo…' : 'Revisar seleção'}
              </button>
            ) : (
              <Link className="text-accent" href="/clients">
                Cadastrar cliente
              </Link>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
