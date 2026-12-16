'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';
import { Badge } from '@/components/ui';
import { send, useData } from '@/lib/data';

type Member = {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'member';
  is_active: boolean;
  last_login_at: string | null;
};
type Invite = { id: string; email: string; role: string; expires_at: string; expired: boolean };
type Team = { me: string; members: Member[]; invites: Invite[] };

const roles: Record<string, string> = { owner: 'Proprietário', admin: 'Administrador', member: 'Membro' };
const day = (s: string) => new Date(s).toLocaleDateString('pt-BR');

export function TeamSection() {
  const { data, error: failed, reload } = useData<Team>('/api/team');
  const [notice, say] = useState<{ text: string; bad?: boolean; link?: string }>();
  const [busy, wait] = useState(false);
  const [copied, mark] = useState(false);

  async function act(body: object, text: string) {
    wait(true);
    say(undefined);
    mark(false);
    try {
      const r = await send<{ link?: string; sent?: boolean }>('/api/team', 'POST', body);
      say({ text: r.sent ? text + ' O link também foi enviado por e-mail.' : text, link: r.link });
      await reload();
      return true;
    } catch (e) {
      say({ text: (e as Error).message, bad: true });
      return false;
    } finally {
      wait(false);
    }
  }

  return (
    <section id="equipe" className="sheet space-y-5 text-sm">
      <div>
        <h2 className="text-base font-semibold text-ink">Equipe</h2>
        <p className="mt-1 text-copy">
          Membros respondem conversas, cadastram contatos e preparam rascunhos. Administradores também
          gerenciam clientes, caixas, campanhas e acessos.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          const email = String(f.get('email'));
          if (
            await act(
              { action: 'invite', email, role: f.get('role') },
              'Convite criado para ' + email + '. Envie este link, ele vale por 7 dias.',
            )
          )
            form.reset();
        }}
      >
        <label className="flex-1 min-w-56">
          E-mail
          <input
            name="email"
            type="email"
            required
            placeholder="pessoa@empresa.com.br"
            className="mt-1 block w-full border border-rule px-3 py-2"
          />
        </label>
        <label>
          Perfil
          <select name="role" className="mt-1 block border border-rule px-3 py-2">
            <option value="member">Membro</option>
            <option value="admin">Administrador</option>
          </select>
        </label>
        <button className="btn" disabled={busy}>
          Convidar
        </button>
      </form>
      {notice && (
        <div
          role={notice.bad ? 'alert' : 'status'}
          className={notice.bad ? 'text-danger' : 'bg-soft p-4 space-y-2'}
        >
          <p>{notice.text}</p>
          {notice.link && (
            <div className="flex gap-2">
              <input
                readOnly
                aria-label="Link de acesso"
                className="min-w-0 flex-1 border border-rule bg-white px-3 py-2 text-xs"
                value={notice.link}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="btn secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(notice.link!).then(
                    () => mark(true),
                    () => {},
                  );
                }}
              >
                <Copy size={14} /> {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          )}
        </div>
      )}
      {failed && (
        <button className="text-danger" onClick={reload}>
          {failed}
        </button>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {data?.members.map((m) => {
          const locked = m.role === 'owner' || m.id === data.me;
          return (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 break-words">
                <p className="font-semibold">
                  {m.name} {m.id === data.me && <span className="font-normal text-muted">(você)</span>}
                </p>
                <p className="text-xs text-muted">
                  {m.email} ·{' '}
                  {m.last_login_at ? 'último acesso em ' + day(m.last_login_at) : 'nunca entrou'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {!m.is_active && <Badge variant="neutral">Sem acesso</Badge>}
                {locked || !m.is_active ? (
                  <span>{roles[m.role]}</span>
                ) : (
                  <select
                    aria-label={'Perfil de ' + m.name}
                    className="border border-line px-2 py-1"
                    value={m.role}
                    disabled={busy}
                    onChange={(e) =>
                      act(
                        { action: 'role', id: m.id, role: e.target.value },
                        'Perfil de ' + m.name + ' atualizado.',
                      )
                    }
                  >
                    <option value="member">Membro</option>
                    <option value="admin">Administrador</option>
                  </select>
                )}
                {!locked && m.is_active && (
                  <button
                    className="text-accent"
                    disabled={busy}
                    onClick={() =>
                      act(
                        { action: 'reset', id: m.id },
                        'Link para ' + m.name + ' criar uma nova senha. Vale por 1 hora.',
                      )
                    }
                  >
                    Nova senha
                  </button>
                )}
                {!locked && (
                  <button
                    className={m.is_active ? 'text-danger' : 'text-accent'}
                    disabled={busy}
                    onClick={() => {
                      if (
                        m.is_active &&
                        !confirm('Retirar o acesso de ' + m.name + '? As sessões abertas terminam agora.')
                      )
                        return;
                      void act(
                        { action: 'active', id: m.id, active: !m.is_active },
                        m.is_active
                          ? m.name + ' não acessa mais a organização.'
                          : m.name + ' voltou a ter acesso.',
                      );
                    }}
                  >
                    {m.is_active ? 'Retirar acesso' : 'Devolver acesso'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {data?.invites.map((i) => (
          <li key={'i' + i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-semibold break-all">{i.email}</p>
              <p className="text-xs text-muted">
                Convite · {roles[i.role]} · {i.expired ? 'expirou em ' : 'vale até '}
                {day(i.expires_at)}
              </p>
            </div>
            <div className="flex gap-4">
              <button
                className="text-accent"
                disabled={busy}
                onClick={() =>
                  act(
                    { action: 'invite', email: i.email, role: i.role },
                    'Novo link para ' + i.email + '. O anterior deixou de valer.',
                  )
                }
              >
                Novo link
              </button>
              <button
                className="text-danger"
                disabled={busy}
                onClick={() => act({ action: 'revoke', id: i.id }, 'Convite cancelado.')}
              >
                Cancelar
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
