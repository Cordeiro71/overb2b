'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { OverRoiIdButton } from '@overroi/id-sdk/react';
import '@overroi/id-sdk/assets/button.css';
import { Brand } from './Brand';

interface AccessProps {
  register?: boolean;
  /** Replaces the sign-in texts for password and invitation pages. */
  copy?: { title: string; text: string; action: string; busy: string };
  oidcEnabled: boolean;
  oidcConfigured: boolean;
  href: string;
  error: string;
  loading: boolean;
  children: ReactNode;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
}

function Trace() {
  return (
    <svg
      className="trace"
      viewBox="0 0 760 380"
      fill="none"
      aria-hidden="true"
      preserveAspectRatio="none"
    >
      {Array.from({ length: 46 }, (_, i) => (
        <path
          key={i}
          stroke="white"
          strokeOpacity={0.18 + i * 0.009}
          strokeWidth=".85"
          d={`M-10 ${128 + i * 4.9} C225 ${128 + i * 5.8} 290 ${395 - i * 6} 458 ${215 - i * 2} S650 ${12 + i * 5} 780 ${8 + i * 5.5}`}
        />
      ))}
      <path
        className="signal-line"
        pathLength="1"
        d="M-10 321 C240 321 304 286 466 155 S666 48 780 48"
        stroke="#45D88D"
        strokeWidth="2.5"
      />
      <path d="M466 155V380" stroke="#45D88D" strokeDasharray="3 5" strokeOpacity=".55" />
      <rect x="460" y="149" width="12" height="12" fill="#45D88D" />
    </svg>
  );
}

export function Access({
  register,
  copy,
  oidcEnabled,
  oidcConfigured,
  href,
  error,
  loading,
  children,
  onSubmit,
}: AccessProps) {
  const sso = oidcEnabled && oidcConfigured;
  return (
    <main className="access">
      <aside>
        <Brand />
        <div className="access-intro">
          <p className="eyebrow">Prospecção B2B</p>
          <p>
            Do primeiro envio
            <br />à resposta.
          </p>
          <p>Organize leads, automatize sequências e acompanhe as conversas de cada cliente.</p>
        </div>
        <Trace />
        <footer>Ecossistema OverRoi</footer>
      </aside>
      <section>
        <div className="access-form">
          <h1>{copy?.title || (register ? 'Criar organização' : 'Entrar no OverB2B')}</h1>
          <p>
            {copy?.text ||
              (register
                ? 'Use o OverRoi ID, a conta única dos apps OverRoi. O plano e o pagamento também ficam nele.'
                : 'Acesse sua conta para continuar.')}
          </p>
          {error && (
            <p role="alert" className="mb-5 text-sm text-danger">
              {error}
            </p>
          )}
          {sso && <OverRoiIdButton theme="light" divider={!register} href={href} />}
          {oidcEnabled && !oidcConfigured && (
            <p className="mb-5 text-sm text-warning">OverRoi ID ainda não configurado. Use seu e-mail.</p>
          )}
          {/* New accounts are born in OverRoi ID, where the plan is. */}
          {!(register && sso) && (
            <form onSubmit={onSubmit}>
              {children}
              <button type="submit" className={sso ? 'btn secondary' : 'btn'} disabled={loading}>
                {copy
                  ? loading
                    ? copy.busy
                    : copy.action
                  : register
                    ? loading
                      ? 'Criando organização…'
                      : 'Criar com e-mail'
                    : loading
                      ? 'Entrando…'
                      : 'Entrar com e-mail'}
                <ArrowRight />
              </button>
            </form>
          )}
          <div className="mt-7 text-sm text-muted">
            {copy || register ? 'Já tem uma conta?' : 'Ainda não tem conta?'}{' '}
            <Link href={copy || register ? '/login' : '/register'}>
              {copy || register ? 'Entrar' : 'Criar organização'}
            </Link>
          </div>
          {!copy && !register && (
            <div className="mt-3 text-sm text-muted">
              <Link href="/reset">Esqueci minha senha</Link>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export function AccessField({
  label,
  name,
  type = 'text',
  value,
  onChange,
  autoComplete,
  placeholder,
  minLength,
}: {
  label: string;
  name: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder: string;
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="access-field">
      <label htmlFor={name}>{label}</label>
      <input
        id={name}
        name={name}
        type={visible ? 'text' : type}
        required
        minLength={minLength}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {type === 'password' && (
        <button
          type="button"
          className="icon-button"
          aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      )}
    </div>
  );
}
