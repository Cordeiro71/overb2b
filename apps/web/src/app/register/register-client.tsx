'use client';

import React, { useState } from 'react';
import { Access, AccessField } from '@/components/Access';
import { useRouter } from 'next/navigation';

interface RegisterClientProps {
  oidcEnabled: boolean;
  oidcConfigured: boolean;
  idUrl: string;
}

export function RegisterClient({ oidcEnabled, oidcConfigured }: RegisterClientProps) {
  const router = useRouter();
  const [organizationName, setOrganizationName] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationName, name, email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Não foi possível criar conta.');
        return;
      }
      router.push('/dashboard');
      router.refresh();
    } catch {
      setError('Erro de conexão com o servidor.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Access
      register
      href="/api/auth/overroi"
      oidcEnabled={oidcEnabled}
      oidcConfigured={oidcConfigured}
      error={error}
      loading={loading}
      onSubmit={handleSubmit}
    >
      <AccessField
        label="Agência ou empresa"
        name="organization"
        autoComplete="organization"
        placeholder="Nome da organização"
        value={organizationName}
        onChange={setOrganizationName}
      />
      <AccessField
        label="Seu nome"
        name="name"
        autoComplete="name"
        placeholder="Nome completo"
        value={name}
        onChange={setName}
      />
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
        autoComplete="new-password"
        minLength={6}
        placeholder="Mínimo de 6 caracteres"
        value={password}
        onChange={setPassword}
      />
    </Access>
  );
}
