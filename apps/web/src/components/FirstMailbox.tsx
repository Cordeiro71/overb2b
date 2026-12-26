'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { waitingForDns } from '@/lib/domain-status';
import type { FirstBox } from '@/lib/first-steps-types';

const providers = {
  google: { smtp: 'smtp.gmail.com', imap: 'imap.gmail.com', dailyLimit: 30 },
  microsoft: { smtp: 'smtp.office365.com', imap: 'outlook.office365.com', dailyLimit: 25 },
  smtp: { smtp: '', imap: '', dailyLimit: 20 },
};

type Connection = { ok: boolean; smtp: boolean; imap: boolean | null };
type ConnectProps = {
  clientId: string;
  clientName: string;
  disabled: boolean;
  onConnected: (mailboxId: string) => void;
  onBusyChange: (busy: boolean) => void;
};

export function FirstMailbox({ clientId, clientName, disabled, onConnected, onBusyChange }: ConnectProps) {
  const [provider, choose] = useState<keyof typeof providers>('google');
  const [checking, setChecking] = useState(false);
  const [connection, setConnection] = useState<Connection>();
  const [error, fail] = useState('');
  const password = useRef<HTMLInputElement>(null);
  const advanced = useRef<HTMLDetailsElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  if (!clientId) return <p role="alert">Escolha o cliente antes de conectar a caixa.</p>;
  const preset = providers[provider];

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || request.current || !clientId || connection?.ok || !password.current) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    const email = value('email');
    password.current.value = '';
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    onBusyChange(true);
    setConnection(undefined);
    fail('');
    try {
      const res = await fetch('/api/mailboxes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          guide: true,
          clientId,
          provider,
          email,
          displayName: value('displayName'),
          username: value('username') || email,
          password: form.get('password'),
          smtpHost: value('smtpHost'),
          smtpPort: Number(value('smtpPort')),
          smtpSecure: value('smtpSecure') === 'tls',
          imapHost: value('imapHost'),
          imapPort: Number(value('imapPort')),
          imapSecure: value('imapSecure') === 'tls',
          dailyLimit: preset.dailyLimit,
          warmupEnabled: true,
          warmupMode: 'native',
          skipWarmupLock: false,
        }),
      });
      const data: { mailbox?: { id: string }; connection?: Connection; error?: string } = await res.json();
      if (controller.signal.aborted) return;
      const result = data.connection;
      if (!res.ok) {
        if (result?.ok === false) setConnection(result);
        fail(
          res.status === 403
            ? 'A conexão não foi autorizada. Confira sua permissão com a equipe.'
            : data.error || 'Não foi possível conectar a caixa. Confira os dados e tente novamente.',
        );
        return;
      }
      if (!data.mailbox?.id || !result?.ok || !result.smtp || !result.imap) throw new Error();
      setConnection(result);
      onConnected(data.mailbox.id);
    } catch {
      if (!controller.signal.aborted)
        fail('Não recebemos a confirmação. Confira as caixas em Envio antes de tentar de novo.');
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setChecking(false);
        onBusyChange(false);
      }
    }
  }

  return (
    <form method="post" onSubmit={connect} className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
      <div>
        <h3 className="section-title">Conecte a caixa de {clientName}</h3>
        <p className="mt-1 text-muted">
          Prefira um endereço dedicado à prospecção. O provedor precisa aceitar envio por SMTP e leitura por
          IMAP com a mesma senha.
        </p>
      </div>
      <fieldset disabled={disabled || checking || connection?.ok} className="min-w-0 space-y-3">
        <label className="block">
          Provedor
          <select
            className="entry-input"
            value={provider}
            onChange={(e) => {
              choose(e.target.value as keyof typeof providers);
              if (password.current) password.current.value = '';
              setConnection(undefined);
              fail('');
            }}
          >
            <option value="google">Google Workspace</option>
            <option value="microsoft">Microsoft 365</option>
            <option value="smtp">Outro provedor</option>
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            Nome do remetente
            <input className="entry-input" name="displayName" required pattern=".*\S.*" />
          </label>
          <label>
            E-mail da caixa
            <input className="entry-input" name="email" type="email" required autoComplete="off" />
          </label>
        </div>
        <details
          key={provider}
          ref={advanced}
          open={provider === 'smtp'}
          onInvalidCapture={() => {
            if (advanced.current) advanced.current.open = true;
          }}
        >
          <summary className="py-2 font-medium text-accent">Configuração avançada</summary>
          <label className="block py-2">
            Usuário, se for diferente do e-mail
            <input className="entry-input" name="username" autoComplete="off" />
          </label>
          {(['smtp', 'imap'] as const).map((protocol) => (
            <fieldset key={protocol} className="min-w-0 py-2">
              <legend className="font-medium">
                {protocol === 'smtp' ? 'Envio (SMTP)' : 'Leitura (IMAP)'}
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2">
                  Servidor de {protocol === 'smtp' ? 'envio' : 'leitura'}
                  <input
                    name={protocol + 'Host'}
                    defaultValue={preset[protocol]}
                    className="entry-input"
                    required
                    minLength={2}
                    pattern="[^\s\/]+"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
                <label>
                  Porta
                  <input
                    name={protocol + 'Port'}
                    type="number"
                    required
                    min={1}
                    max={65535}
                    defaultValue={protocol === 'smtp' ? 587 : 993}
                    className="entry-input"
                  />
                </label>
                <label>
                  Segurança
                  <select
                    name={protocol + 'Secure'}
                    defaultValue={protocol === 'smtp' ? 'starttls' : 'tls'}
                    className="entry-input"
                  >
                    <option value="tls">TLS</option>
                    <option value="starttls">STARTTLS</option>
                  </select>
                </label>
              </div>
            </fieldset>
          ))}
        </details>
        <label className="block">
          Senha da caixa ou senha de app
          <input
            className="entry-input"
            name="password"
            ref={password}
            type="password"
            autoComplete="off"
            required
            maxLength={400}
          />
        </label>
        <p className="text-muted">
          Vamos conferir o acesso sem enviar mensagens. Caixas novas precisam de 14 dias de preparo.
        </p>
        <button className="btn" type="submit">
          {checking ? 'Conferindo envio e leitura das respostas…' : 'Verificar e conectar'}
        </button>
      </fieldset>
      {connection && (
        <ul role="status" className="bg-soft p-3">
          <li>{connection.smtp ? 'Envio confirmado.' : 'Envio não confirmado.'}</li>
          <li>
            {connection.imap === null
              ? 'Leitura ainda não testada.'
              : connection.imap
                ? 'Leitura das respostas confirmada.'
                : 'Leitura das respostas indisponível.'}
          </li>
        </ul>
      )}
      {error && (
        <div className="space-y-2">
          <p className="text-danger" role="alert">
            {error}
          </p>
          {connection && (
            <button
              type="button"
              className="btn secondary"
              disabled={disabled}
              onClick={() => {
                if (connection.imap === false && advanced.current) {
                  advanced.current.open = true;
                  advanced.current.querySelector<HTMLInputElement>('[name=imapHost]')?.focus();
                } else password.current?.focus();
              }}
            >
              {connection.imap === false ? 'Conferir leitura' : 'Corrigir acesso'}
            </button>
          )}
        </div>
      )}
    </form>
  );
}

const instructions = {
  mx: 'MX indica onde receber as respostas.',
  spf: 'SPF autoriza o provedor a enviar pelo domínio.',
  dkim: 'DKIM identifica a assinatura das mensagens.',
  dmarc: 'DMARC define como tratar mensagens que falham na autenticação.',
};

type DomainProps = {
  box: FirstBox;
  clientName: string;
  disabled: boolean;
  onChecked: () => void;
};

export function FirstDomain({ box, clientName, disabled, onChecked }: DomainProps) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const domain = box.email.split('@').pop();
  const ready = box.dnsScore >= 90;
  const pending = waitingForDns({
    dns_score: box.dnsScore,
    dns_checked_at: box.dnsCheckedAt,
    dns_health: { nextCheckAt: box.dnsHealth?.nextCheckAt === null ? null : undefined },
  });
  const missing = (Object.keys(instructions) as Array<keyof typeof instructions>).filter((key) => {
    const item = box.dnsHealth?.[key];
    return item && typeof item === 'object' && 'ok' in item && item.ok === false;
  });
  const names = missing.map((key) => key.toUpperCase()).join(', ');
  const message = `Confira ${names || 'os registros de envio e leitura'} no serviço onde você registrou ${domain}. Use os valores fornecidos pelo provedor de e-mail.`;

  async function check() {
    if (request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    fail('');
    setCopy('idle');
    try {
      const res = await fetch('/api/mailboxes/' + encodeURIComponent(box.id) + '/check-dns', {
        method: 'POST',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (res.status === 403 || res.status === 404) onChecked();
        fail(
          res.status === 403 || res.status === 404
            ? 'Não temos acesso a esta caixa. Confira o cliente selecionado.'
            : 'Não conseguimos conferir o domínio agora. Tente novamente.',
        );
      } else onChecked();
    } catch {
      if (!controller.signal.aborted) fail('Falha de conexão. Seu texto continua aqui.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <aside className="min-w-0 space-y-3 border-l-2 border-line pl-4 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-semibold">
        {ready ? 'Domínio de ' : 'Confira o domínio de '}
        {clientName}
      </h3>
      <div role="status" className="space-y-2">
        {ready ? (
          <p>As configurações de envio de {domain} foram verificadas.</p>
        ) : (
          <>
            <p>{message}</p>
            <p>
              {pending
                ? 'Pode levar algumas horas. Vamos conferir novamente.'
                : 'As verificações automáticas terminaram.'}{' '}
              Você pode continuar escrevendo.
            </p>
          </>
        )}
        {box.dnsCheckedAt && (
          <p className="text-xs text-muted">
            Última verificação em{' '}
            <time dateTime={box.dnsCheckedAt}>
              {new Date(box.dnsCheckedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
            </time>
          </p>
        )}
      </div>
      {!ready && (
        <>
          {missing.length > 0 && (
            <details>
              <summary className="py-2 font-medium text-accent">O que preciso conferir?</summary>
              <ul className="space-y-1">
                {missing.map((key) => (
                  <li key={key}>{instructions[key]}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn secondary" disabled={busy || disabled} onClick={check}>
              {busy ? 'Conferindo…' : 'Conferir agora'}
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message);
                  setCopy('copied');
                } catch {
                  setCopy('manual');
                }
              }}
            >
              Copiar instruções
            </button>
          </div>
          {copy === 'copied' && <p role="status">Instruções copiadas.</p>}
          {copy === 'manual' && (
            <label className="block">
              Selecione o texto e copie as instruções.
              <textarea
                readOnly
                className="entry-input"
                rows={4}
                value={message}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </aside>
  );
}
