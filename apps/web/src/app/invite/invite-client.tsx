'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Access, AccessField } from '@/components/Access';
import { clearData, send } from '@/lib/data';

export function InviteClient() {
  const token = useSearchParams().get('token') || '';
  const [invite, setInvite] = useState<{ email: string; organization: string }>();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('/api/auth/invite?token=' + encodeURIComponent(token))
      .then(async (r) => {
        const body = await r.json();
        if (r.ok) setInvite(body);
        else setError(body.error);
      })
      .catch(() => setError('Falha de conexão. Recarregue a página.'));
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!invite) return;
    setLoading(true);
    setError('');
    try {
      await send('/api/auth/invite', 'POST', { token, name, password });
      clearData();
      window.location.assign('/dashboard');
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  return (
    <Access
      href=""
      oidcEnabled={false}
      oidcConfigured={false}
      error={error}
      loading={loading || !invite}
      onSubmit={submit}
      copy={{
        title: invite ? 'Entrar em ' + invite.organization : 'Convite',
        text: invite ? 'Crie o acesso de ' + invite.email + '.' : error ? '' : 'Conferindo o convite…',
        action: 'Criar acesso',
        busy: loading ? 'Criando acesso…' : 'Criar acesso',
      }}
    >
      {invite && (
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
