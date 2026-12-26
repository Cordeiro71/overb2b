'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui';
import { send } from '@/lib/data';

const field = 'mt-1 block w-full border border-rule bg-white px-3 py-2 text-sm';

/** For a mailbox bought somewhere else. The ones bought in the app arrive by themselves. */
export function Deliver({
  organization,
  close,
  done,
}: {
  organization: { id: string; name: string };
  close: () => void;
  done: (text: string, bad: boolean) => void;
}) {
  const [google, pick] = useState(true);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const password = e.currentTarget.elements.namedItem('password');
    if (password instanceof HTMLInputElement) password.value = '';
    const text = (k: string) => String(f.get(k) || '').trim();
    const smtpPort = google ? 587 : Number(text('smtpPort'));
    const imapPort = google ? 993 : Number(text('imapPort'));
    const email = text('email');
    wait(true);
    fail('');
    try {
      const r = await send<{ ok: true; dns: number }>(
        '/api/platform/mailboxes',
        'POST',
        {
          organizationId: organization.id,
          email,
          displayName: text('displayName'),
          username: email,
          // Google shows the app password in groups of four.
          password: google ? text('password').replace(/\s+/g, '') : text('password'),
          provider: google ? 'google' : 'smtp',
          smtpHost: google ? 'smtp.gmail.com' : text('smtpHost'),
          smtpPort,
          smtpSecure: smtpPort === 465,
          imapHost: google ? 'imap.gmail.com' : text('imapHost'),
          imapPort,
          imapSecure: imapPort === 993,
          dailyLimit: Number(text('dailyLimit')),
          warmupMode: f.get('warmup') === 'on' ? 'external' : 'off',
          skipWarmupLock: f.get('warm') === 'on',
        },
      );
      done(`${email} entregue a ${organization.name}. Envio e leitura confirmados. DNS ${r.dns}/100.`, false);
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }

  return (
    <Modal
      open
      onClose={close}
      title="Entregar caixa pronta"
      subtitle={organization.name}
      maxWidth="max-w-xl"
    >
      <form className="space-y-4 text-sm" onSubmit={submit}>
        <p className="text-copy">
          Para uma caixa que você comprou fora do app. Se ela já foi entregue, isto troca a senha.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            E-mail
            <input
              name="email"
              type="email"
              required
              className={field}
              placeholder="ana@dominiodocliente.com"
            />
          </label>
          <label>
            Nome do remetente
            <input name="displayName" required className={field} placeholder="Ana | Empresa do cliente" />
          </label>
          <label>
            Senha de app
            <input
              name="password"
              type="password"
              disabled={busy}
              maxLength={400}
              required
              autoComplete="new-password"
              className={field}
            />
          </label>
          <label>
            Limite por dia
            <input
              name="dailyLimit"
              type="number"
              min={1}
              max={200}
              required
              defaultValue={15}
              className={field}
            />
          </label>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={google} onChange={(e) => pick(e.target.checked)} /> É uma caixa
          Google
        </label>
        {!google && (
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
            <label>
              Servidor de envio
              <input name="smtpHost" required className={field} />
            </label>
            <label>
              Porta
              <input name="smtpPort" type="number" required defaultValue={587} className={field} />
            </label>
            <label>
              Servidor de leitura
              <input name="imapHost" required className={field} />
            </label>
            <label>
              Porta
              <input name="imapPort" type="number" required defaultValue={993} className={field} />
            </label>
          </div>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" name="warmup" defaultChecked /> Aquecer automaticamente
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="warm" /> Já está aquecida, liberar agora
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
            {busy ? 'Testando o acesso…' : 'Entregar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
