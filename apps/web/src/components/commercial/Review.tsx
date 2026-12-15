'use client';
import { useEffect, useState } from 'react';
import { Modal } from '../ui';
import { useClientScope } from '../ClientContext';
type ReviewData = {
  token: string;
  boxes: { id: string; email: string; selected: boolean; client_id: string | null }[];
  audience: { id: string; email: string; company: string; status: string | null }[];
  first?: { subject_template: string; body_template: string };
  campaign: {
    client_name: string;
    status: string;
    send_window_start: string;
    send_window_end: string;
    timezone: string;
    variant?: string;
    ended_at?: string;
    control_body?: string;
  };
};
export function Review({
  campaign,
  activate,
  close,
  done,
}: {
  campaign: { id: string; client_id: string; name: string };
  activate: boolean;
  close: () => void;
  done: (n: number) => void;
}) {
  const [data, set] = useState<ReviewData>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const [contacts, choose] = useState<string[]>([]),
    [boxes, change] = useState<string[]>([]);
  const { selectedClientId } = useClientScope();
  const [scope] = useState(selectedClientId);
  const toggle = (a: string[], id: string) => (a.includes(id) ? a.filter((i) => i !== id) : [...a, id]);
  async function send(preview: boolean) {
    wait(true);
    fail('');
    try {
      const res = await fetch('/api/campaigns/' + campaign.id + '/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: campaign.client_id,
          activate,
          preview,
          token: data?.token,
          contacts,
          boxes,
        }),
      });
      const value = await res.json();
      if (!res.ok) throw Error(value.error);
      if (preview) {
        set(value);
        change(
          value.boxes
            .filter((b: ReviewData['boxes'][number]) => b.selected)
            .map((b: ReviewData['boxes'][number]) => b.id),
        );
      } else done(value.enrolled);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void send(true);
  }, []);
  useEffect(() => {
    if (scope !== selectedClientId) close();
  }, [selectedClientId, scope, close]);
  const pending = data?.audience.filter((a) => !a.status) || [],
    existing = (data?.audience.length || 0) - pending.length;
  const c = data?.campaign;
  return (
    <Modal title="Revisar campanha" open onClose={close}>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      {!data && !error && <p>Conferindo a base…</p>}
      {data && c && (
        <div className="space-y-5 text-sm">
          <h3 className="font-semibold">
            {c.client_name} · {campaign.name}
          </h3>
          <p>
            {c.send_window_start}–{c.send_window_end} · {c.timezone}
          </p>
          <fieldset className="space-y-2">
            <legend className="font-semibold mb-2">Remetentes</legend>
            {data.boxes
              .filter((b) => c.status === 'draft' || b.selected)
              .map((b) => (
                <label className="block break-all" key={b.id}>
                  <input
                    type="checkbox"
                    disabled={c.status !== 'draft'}
                    checked={boxes.includes(b.id)}
                    onChange={() => change(toggle(boxes, b.id))}
                  />{' '}
                  {b.email}
                  {!b.client_id ? ' · Compartilhada' : ''}
                </label>
              ))}
            {!boxes.length && <p>Selecione uma caixa pronta ou conecte uma em Envio.</p>}
          </fieldset>
          <div>
            <p className="font-semibold">
              Público · {existing} já inscritos · {contacts.length} novos
            </p>
            {!pending.length ? (
              <p className="text-muted mt-1">Nenhum contato novo elegível.</p>
            ) : (
              <>
                <label className="block py-2">
                  <input
                    type="checkbox"
                    checked={contacts.length === pending.length}
                    onChange={(e) => choose(e.target.checked ? pending.map((a) => a.id) : [])}
                  />{' '}
                  Selecionar os {pending.length} elegíveis
                </label>
                <div className="max-h-40 overflow-auto">
                  {pending.map((a) => (
                    <label key={a.id} className="block break-words py-1">
                      <input
                        type="checkbox"
                        checked={contacts.includes(a.id)}
                        onChange={() => choose(toggle(contacts, a.id))}
                      />{' '}
                      {a.email} · {a.company}
                    </label>
                  ))}
                </div>
              </>
            )}
            {existing > 0 && (
              <details>
                <summary>Ver inscritos elegíveis</summary>
                {data.audience
                  .filter((a) => a.status)
                  .map((a) => (
                    <p key={a.id}>{a.email}</p>
                  ))}
              </details>
            )}
          </div>
          <div className="border-t border-rule pt-3">
            <b>{data.first?.subject_template}</b>
            <p className="whitespace-pre-wrap break-words mt-2">
              {c.control_body && !c.ended_at ? c.control_body : data.first?.body_template}
            </p>
            {c.variant && !c.ended_at && (
              <p className="whitespace-pre-wrap mt-2">Variante B · {c.variant}</p>
            )}
          </div>
          {(activate || c.status === 'active') && (
            <p>O envio poderá começar na próxima janela disponível.</p>
          )}
          <button
            className="btn"
            disabled={busy || !boxes.length || (!contacts.length && !(existing && activate))}
            onClick={() => send(false)}
          >
            {busy
              ? 'Confirmando…'
              : activate
                ? 'Confirmar e ativar'
                : c.status === 'active'
                  ? 'Inscrever e liberar envios'
                  : 'Confirmar inscrição'}
          </button>
        </div>
      )}
    </Modal>
  );
}
