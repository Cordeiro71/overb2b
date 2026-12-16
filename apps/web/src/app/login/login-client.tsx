'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { Access, AccessField } from '@/components/Access';
import { useRouter, useSearchParams } from 'next/navigation';
import { clearData } from '@/lib/data';

const OVERROI_ERROR_MESSAGES: Record<string, string> = {
  account_blocked: 'Sua conta está bloqueada no OverRoi ID. Entre em contato com o suporte.',
  account_pending: 'Sua conta no OverRoi ID ainda aguarda aprovação.',
  account_refused: 'O acesso desta conta foi recusado pelo OverRoi ID.',
  app_not_allowed: 'Sua conta ainda não tem acesso liberado ao OverB2B no OverRoi ID.',
  cancelled: 'Login com OverRoi ID cancelado.',
  identity_mismatch: 'Esta conta OverRoi ID já está vinculada a outro usuário.',
  email_not_verified: 'Verifique seu e-mail no OverRoi ID antes de entrar.',
  not_configured: 'O acesso pelo OverRoi ID ainda não está configurado.',
  unavailable: 'OverRoi ID temporariamente indisponível. Tente novamente em instantes.',
  invalid_callback: 'Sessão de login expirada. Tente entrar novamente.',
  invalid_token: 'Não foi possível validar sua identidade no OverRoi ID.',
};

interface LoginClientProps {
  oidcEnabled: boolean;
  oidcConfigured: boolean;
  idUrl: string;
}

function LoginFormInner({ oidcEnabled, oidcConfigured }: LoginClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (searchParams.get('verify') === 'expired')
      setError('O link de confirmação expirou. Entre com sua senha para continuar.');
    const code = searchParams.get('overroi_error');
    if (code) {
      setError(OVERROI_ERROR_MESSAGES[code] || 'Não foi possível concluir a entrada pelo OverRoi ID.');
    }
  }, [searchParams]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Não foi possível entrar.');
        return;
      }
      // Pages kept from another person must not survive a new sign-in.
      clearData();
      const market = nextParam === '/companies/market' || nextParam?.startsWith('/companies/market?');
      router.push(market && nextParam ? nextParam : '/dashboard');
    } catch {
      setError('Erro de conexão com o servidor.');
    } finally {
      setLoading(false);
    }
  }

  const nextParam = searchParams.get('next');
  const oidcHref = nextParam
    ? `/api/auth/overroi?next=${encodeURIComponent(nextParam)}`
    : '/api/auth/overroi';

  return (
    <Access
      href={oidcHref}
      oidcEnabled={oidcEnabled}
      oidcConfigured={oidcConfigured}
      error={error}
      loading={loading}
      onSubmit={handleSubmit}
    >
      <AccessField
        label="E-mail"
        type="email"
        name="email"
        autoComplete="email"
        placeholder="voce@empresa.com.br"
        value={email}
        onChange={setEmail}
      />
      <AccessField
        label="Senha"
        type="password"
        name="password"
        autoComplete="current-password"
        placeholder="Digite sua senha"
        value={password}
        onChange={setPassword}
      />
    </Access>
  );
}

export function LoginClient(props: LoginClientProps) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <LoginFormInner {...props} />
    </Suspense>
  );
}
