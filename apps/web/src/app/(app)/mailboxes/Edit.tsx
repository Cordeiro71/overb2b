'use client';

import { useState } from 'react';
import { useClientScope } from '@/components/ClientContext';
import { Modal } from '@/components/ui';
import { send, useData } from '@/lib/data';

const field = 'mt-1 block w-full border border-rule bg-white px-3 py-2 text-sm';
type Connection = {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  username: string;
};
export type EditableMailbox = {
  id: string;
  client_id: string | null;
  email: string;
  display_name: string;
  daily_limit: number;
  status: string;
  warmup_mode: string;
  warmup_daily_target: number;
  managed?: boolean;
};

export function EditMailbox({
  mailbox: m,
  managedWarmup,
  close,
  saved,
}: {
  mailbox: EditableMailbox;
  managedWarmup: boolean;
  close: () => void;
  saved: (message: string, ok: boolean) => void;
}) {
  const { clients } = useClientScope();
  const { data, error: failed, reload } = useData<{ connection: Connection | null }>('/api/mailboxes/' + m.id);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const stopped = m.status === 'disabled';

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (key: string) => String(f.get(key) || '').trim();
    const next = {
      smtpHost: text('smtpHost'),
      smtpPort: Number(text('smtpPort')),
      smtpSecure: Number(text('smtpPort')) === 465,
      imapHost: text('imapHost'),
      imapPort: Number(text('imapPort')),
      imapSecure: Number(text('imapPort')) === 993 || Boolean(data?.connection?.imapSecure),
      username: text('username'),
      password: String(f.get('password') || ''),
    };
    const was = data?.connection;
    // Testing the connection takes a few seconds. Only do it when the access really changed.
    const changed =
      !m.managed &&
      (Boolean(next.password) ||
        !was ||
        (['smtpHost', 'smtpPort', 'imapHost', 'imapPort', 'username'] as const).some(
          (k) => was[k] !== next[k],
        ));
    const running = f.get('running') === 'on';
    wait(true);
    fail('');
    try {
      const result = await send<{ connection: { ok: boolean; error?: string } | null }>(
        '/api/mailboxes/' + m.id,
        'PATCH',
        {
          displayName: text('displayName'),
          clientId: text('clientId') || null,
          ...(!m.managed && {
            dailyLimit: Number(text('dailyLimit')),
            warmupMode: text('warmupMode'),
            warmupEnabled: text('warmupMode') !== 'off',
            warmupDailyTarget: Number(text('warmupDailyTarget')),
          }),
          status: running === stopped ? (running ? 'ready' : 'disabled') : undefined,
          credentials: changed ? next : undefined,
        },
      );
      // The next opening must start from what is saved now.
      await reload();
      if (result.connection && !result.connection.ok) {
        saved(
          m.email + ' salva, mas o novo acesso foi recusado e o anterior continua: ' + result.connection.error,
          false,
        );
      } else saved(m.email + ' atualizada.' + (result.connection ? ' Acesso confirmado.' : ''), true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }

  return (
    <Modal open onClose={close} title="Editar caixa" subtitle={m.email} maxWidth="max-w-2xl">
      {failed && <p className="text-sm text-danger">{failed}</p>}
      {!data && !failed && <p className="text-sm text-muted">Carregando…</p>}
      {data && (
        <form key={JSON.stringify(data.connection)} className="space-y-5 text-sm" onSubmit={save}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              Nome de exibição
              <input name="displayName" required className={field} defaultValue={m.display_name} />
            </label>
            <label>
              Cliente
              <select name="clientId" className={field} defaultValue={m.client_id || ''}>
                <option value="">Compartilhada entre clientes</option>
                {clients
                  .filter((c) => c.status !== 'archived' || c.id === m.client_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            {data.connection && (
              <>
                <label>
                  Limite diário de prospecção
                  <input
                    name="dailyLimit"
                    type="number"
                    min={1}
                    max={200}
                    required
                    className={field}
                    defaultValue={m.daily_limit}
                  />
                </label>
                <label>
                  Nova senha ou senha de app
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    className={field}
                    placeholder="Deixe em branco para manter"
                  />
                </label>
                <label>
                  Aquecimento
                  <select name="warmupMode" className={field} defaultValue={m.warmup_mode}>
                    <option value="native">Só entre as suas caixas</option>
                    {(managedWarmup || m.warmup_mode === 'external') && (
                      <option value="external">Automático</option>
                    )}
                    <option value="off">Desativado</option>
                  </select>
                </label>
                <label>
                  Meta diária de aquecimento
                  <input
                    name="warmupDailyTarget"
                    type="number"
                    min={0}
                    max={60}
                    required
                    className={field}
                    defaultValue={m.warmup_daily_target}
                  />
                </label>
              </>
            )}
          </div>
          {data.connection ? (
            <details open={!data.connection.smtpHost}>
              <summary className="cursor-pointer">
                Servidores · {data.connection.smtpHost || 'preencha de novo'}
              </summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-[1fr_7rem]">
                <label>
                  SMTP
                  <input
                    name="smtpHost"
                    required
                    className={field}
                    defaultValue={data.connection.smtpHost}
                  />
                </label>
                <label>
                  Porta
                  <input
                    name="smtpPort"
                    type="number"
                    required
                    className={field}
                    defaultValue={data.connection.smtpPort}
                  />
                </label>
                <label>
                  IMAP
                  <input
                    name="imapHost"
                    required
                    className={field}
                    defaultValue={data.connection.imapHost}
                  />
                </label>
                <label>
                  Porta
                  <input
                    name="imapPort"
                    type="number"
                    required
                    className={field}
                    defaultValue={data.connection.imapPort}
                  />
                </label>
                <label className="sm:col-span-2">
                  Usuário
                  <input
                    name="username"
                    required
                    className={field}
                    defaultValue={data.connection.username}
                  />
                </label>
              </div>
            </details>
          ) : (
            <p className="text-copy">
              Caixa gerenciada pela OverRoi. O suporte cuida do acesso, do limite e do aquecimento.
            </p>
          )}
          <label className="flex items-start gap-2">
            <input type="checkbox" name="running" className="mt-1" defaultChecked={!stopped} />
            <span>
              Caixa em uso
              <span className="block text-xs text-muted">
                Desmarque para parar envios, leitura e aquecimento sem remover a caixa.
              </span>
            </span>
          </label>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn secondary" onClick={close}>
              Cancelar
            </button>
            <button className="btn" disabled={busy}>
              {busy ? 'Salvando e testando…' : 'Salvar'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

type Delivery = {
  key: string;
  email: string;
  mailbox: string;
  created_at: string;
  error: string | null;
  origin: string | null;
};
/** The provider received the message and the confirmation was lost. Only the sent folder knows the answer. */
export function Unconfirmed({ canManage, changed }: { canManage: boolean; changed: () => void }) {
  const { data, reload } = useData<{ deliveries: Delivery[] }>('/api/mailboxes/deliveries');
  const [error, fail] = useState('');
  const [busy, wait] = useState('');
  if (!data?.deliveries.length) return null;
  return (
    <section className="border border-line bg-white p-5 space-y-3 text-sm">
      <h2 className="section-title">Envios sem confirmação</h2>
      <p className="text-copy">
        A conexão caiu antes da confirmação do provedor. Confira a pasta Enviados da caixa. Só estes
        contatos ficam em espera, as outras mensagens continuam saindo.
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <ul className="divide-y divide-line">
        {data.deliveries.map((d) => (
          <li key={d.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 break-words">
              <p className="font-semibold">{d.email}</p>
              <p className="text-xs text-muted">
                {d.mailbox} · {d.origin} ·{' '}
                {new Date(d.created_at).toLocaleString('pt-BR', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </p>
            </div>
            {canManage && (
              <div className="flex gap-2">
                {([true, false] as const).map((delivered) => (
                  <button
                    key={String(delivered)}
                    className="btn secondary"
                    disabled={Boolean(busy)}
                    onClick={async () => {
                      wait(d.key);
                      fail('');
                      try {
                        await send('/api/mailboxes/deliveries', 'POST', { key: d.key, delivered });
                      } catch (e) {
                        fail((e as Error).message);
                      }
                      await reload();
                      changed();
                      wait('');
                    }}
                  >
                    {delivered ? 'Foi enviado' : 'Não saiu, reenviar'}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
