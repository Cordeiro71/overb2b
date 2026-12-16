'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Access, AccessField } from '@/components/Access';
import { send } from '@/lib/data';

/** Without a token asks for the link. With a token creates the new password. */
export function ResetClient() {
  const token = useSearchParams().get('token') || '';
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (done && token) {
      window.location.assign('/login');
      return;
    }
    setLoading(true);
    setError('');
    setDone('');
    try {
      if (token) {
        await send('/api/auth/reset', 'POST', { token, password: value });
        setDone('Senha alterada. Entre com a nova senha.');
      } else {
        const r = await send<{ mail: boolean }>('/api/auth/forgot', 'POST', { email: value });
        setDone(
          r.mail
            ? 'Se houver uma conta com este e-mail, o link chega em instantes e vale por 1 hora.'
            : 'O envio de e-mails não está configurado. Peça a um administrador da sua organização um link em Organização › Equipe, ou entre com o OverRoi ID.',
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Access
      href=""
      oidcEnabled={false}
      oidcConfigured={false}
      error={error}
      loading={loading}
      onSubmit={submit}
      copy={
        token
          ? {
              title: 'Criar nova senha',
              text: done || 'As sessões abertas em outros aparelhos serão encerradas.',
              action: done ? 'Ir para a entrada' : 'Salvar senha',
              busy: 'Salvando…',
            }
          : {
              title: 'Esqueci minha senha',
              text: done || 'Informe o e-mail da sua conta para receber um link.',
              action: 'Enviar link',
              busy: 'Enviando…',
            }
      }
    >
      {token ? (
        done ? null : (
          <AccessField
            label="Nova senha"
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={8}
            placeholder="Mínimo de 8 caracteres"
            value={value}
            onChange={setValue}
          />
        )
      ) : (
        <AccessField
          label="E-mail"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="voce@empresa.com.br"
          value={value}
          onChange={setValue}
        />
      )}
    </Access>
  );
}
