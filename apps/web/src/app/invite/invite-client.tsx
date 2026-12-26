'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Access, AccessField } from '@/components/Access';
import { clearData, send } from '@/lib/data';

type Invitation = { id: string; email: string; organization: string; role: 'admin' | 'member' };
const roleName = { admin: 'administrador', member: 'membro' };
const errors: Record<string, string> = {
  invite_mismatch: 'Este convite é para outra conta.',
  identity_mismatch: 'Este convite é para outra conta.',
  invite_conflict: 'Esta conta já pertence a uma organização. Peça à equipe um convite para outro e-mail.',
  email_not_verified: 'Verifique seu e-mail no OverRoi ID antes de entrar.',
  cancelled: 'Entrada pelo OverRoi ID cancelada.',
};

export function InviteClient({ allowId }: { allowId: boolean }) {
  const params = useSearchParams();
  const token = params.get('token') || '';
  const viaId = params.get('via') === 'id' && !token;
  const code = params.get('overroi_error');
  const [choices, setChoices] = useState<Invitation[]>([]);
  const [selected, setSelected] = useState('');
  const [nonce, setNonce] = useState('');
  const [switchAccount, setSwitchAccount] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const invite = choices.find(i => i.id === selected);
  const next = token ? '/invite?token=' + encodeURIComponent(token) : '/dashboard';
  const idHref = '/api/auth/overroi?next=' + encodeURIComponent(next);

  useEffect(() => {
    const controller = new AbortController();
    setChoices([]);
    setSelected('');
    setError(code ? errors[code] || 'Não foi possível entrar pelo OverRoi ID. Tente novamente.' : '');
    setSwitchAccount(code === 'invite_mismatch' || code === 'identity_mismatch');
    fetch('/api/auth/invite?' + (viaId ? 'via=id' : 'token=' + encodeURIComponent(token)), {
      signal: controller.signal,
    })
      .then(async (r) => {
        const body = await r.json();
        if (controller.signal.aborted) return;
        if (!r.ok) {
          setError(body.error);
          setSwitchAccount(r.status === 403);
          return;
        }
        const invitations = viaId ? body.invitations : [body];
        setChoices(invitations);
        if (invitations.length === 1) setSelected(invitations[0].id);
        setNonce(body.nonce || '');
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Falha de conexão. Recarregue a página.');
      });
    return () => controller.abort();
  }, [token, viaId, code]);

  async function changeAccount() {
    setLoading(true);
    try {
      await send('/api/auth/logout', 'POST');
      clearData();
      window.location.assign(allowId ? idHref + '&switch=1' : next);
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (switchAccount) return changeAccount();
    if (!invite) return;
    setLoading(true);
    setError('');
    try {
      await send('/api/auth/invite', 'POST', viaId ? { id: invite.id, nonce } : { token, name, password });
      clearData();
      window.location.assign('/dashboard');
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  const action = switchAccount ? 'Trocar de conta' : 'Aceitar convite';
  return (
    <Access
      href={idHref}
      oidcEnabled={allowId && !!invite && !viaId && !switchAccount}
      oidcConfigured={allowId}
      error={error}
      loading={loading || (!invite && !switchAccount)}
      onSubmit={submit}
      copy={{
        title: invite ? `Você foi convidado para ${invite.organization} como ${roleName[invite.role]}.` : 'Convite',
        text: choices.length ? `E-mail do convite: ${choices[0].email}` : error ? 'Confira o acesso.' : 'Conferindo o convite…',
        action,
        busy: loading ? 'Aguarde…' : action,
      }}
    >
      {choices.length > 1 && (
        <fieldset>
          <legend>Escolha a equipe em que quer entrar</legend>
          {choices.map(i => (
            <label key={i.id} className="flex items-center gap-2 py-2">
              <input type="radio" name="invitation" checked={selected === i.id} onChange={() => setSelected(i.id)} />
              {i.organization} ({roleName[i.role]})
            </label>
          ))}
        </fieldset>
      )}
      {invite && !viaId && !switchAccount && (
        <>
          <AccessField
            label="Seu nome"
            name="name"
            autoComplete="name"
            placeholder="Nome completo"
            value={name}
            onChange={setName}
          />
          <AccessField
            label="Senha"
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={8}
            placeholder="Mínimo de 8 caracteres"
            value={password}
            onChange={setPassword}
          />
        </>
      )}
    </Access>
  );
}
