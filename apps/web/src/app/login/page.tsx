'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, ShieldCheck, Zap } from 'lucide-react';
import { OverRoiIdButton } from '@overroi/id-sdk/react';
import '@overroi/id-sdk/assets/button.css';

const OVERROI_ERROR_MESSAGES: Record<string, string> = {
  account_blocked: 'Sua conta está bloqueada no OverRoi ID. Entre em contato com o suporte.',
  account_pending: 'Sua conta no OverRoi ID ainda aguarda aprovação.',
  account_refused: 'O acesso desta conta foi recusado pelo OverRoi ID.',
  app_not_allowed: 'Sua conta ainda não tem acesso liberado ao OverB2B no OverRoi ID.',
  cancelled: 'Login com OverRoi ID cancelado.',
  identity_mismatch: 'Esta conta OverRoi ID já está vinculada a outro usuário.',
  email_not_verified: 'Verifique seu e-mail no OverRoi ID antes de entrar.',
  unavailable: 'OverRoi ID temporariamente indisponível. Tente novamente em instantes.',
  invalid_callback: 'Sessão de login expirada. Tente entrar novamente.',
  invalid_token: 'Não foi possível validar sua identidade no OverRoi ID.',
};

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [oidcEnabled, setOidcEnabled] = useState(false);

  useEffect(() => {
    const code = searchParams.get('overroi_error');
    if (code) {
      setError(
        OVERROI_ERROR_MESSAGES[code] ||
          'Não foi possível concluir a entrada pelo OverRoi ID.',
      );
    }
  }, [searchParams]);

  useEffect(() => {
    let active = true;
    fetch('/api/overroi/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { oidcEnabled?: boolean } | null) => {
        if (active && data?.oidcEnabled) {
          setOidcEnabled(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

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
      router.push('/dashboard');
      router.refresh();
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
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Left brand panel */}
      <div className="hidden flex-col justify-between bg-[#0B1120] p-12 text-white lg:flex">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <span className="text-xl font-bold tracking-tight">OverB2B</span>
              <span className="ml-2 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                Ecossistema OverRoi
              </span>
            </div>
          </div>
        </div>

        <div className="max-w-md space-y-6">
          <h1 className="text-4xl font-bold leading-tight tracking-tight">
            Cold email em escala com entregabilidade de ponta — integrado ao OverRoi ID.
          </h1>
          <p className="text-slate-400 leading-relaxed">
            Isolamento multi-cliente para agências e SaaS, fluxos visuais de prospecção, MX Routing
            automático (Google → Google, Microsoft → Microsoft), warmup híbrido e IA controlada
            centralmente pelo Cofre do OverRoi ID.
          </p>
          <div className="grid grid-cols-2 gap-4 pt-2 text-sm text-slate-300">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="font-semibold text-white">Roteamento de IA OverRoi</p>
              <p className="mt-1 text-xs text-slate-400">
                Chaves, teto de gasto e créditos de IA governados em um só lugar no OverRoi ID.
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="font-semibold text-white">MX Routing + Fluxos</p>
              <p className="mt-1 text-xs text-slate-400">
                Estúdio visual de cadências com plain-text puro e Unibox inteligente.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          Credenciais SMTP/IMAP cifradas com AES-256-GCM • SSO e Cofre de IA via OverRoi ID
        </div>
      </div>

      {/* Right login form */}
      <div className="flex items-center justify-center bg-slate-50 p-8">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="mb-6">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
              Ecossistema OverRoi
            </div>
            <h2 className="text-2xl font-bold text-slate-900">Entrar no OverB2B</h2>
            <p className="mt-1 text-sm text-slate-500">
              Acesse sua operação de prospecção B2B.
            </p>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          )}

          {oidcEnabled && (
            <div className="mb-2">
              <OverRoiIdButton theme="light" subtitle divider href={oidcHref} />
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">E-mail</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@suaagencia.com.br"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Senha</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {loading ? 'Entrando...' : 'Entrar'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-5 border-t border-slate-100 pt-5 text-center text-sm text-slate-600">
            Ainda não tem conta?{' '}
            <Link href="/register" className="font-semibold text-indigo-600 hover:text-indigo-700">
              Criar organização
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <LoginFormContent />
    </Suspense>
  );
}
