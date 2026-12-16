'use client';

import { useState } from 'react';
import { Badge, MailboxStatusBadge } from '@/components/ui';
import { send, useData } from '@/lib/data';
import { Deliver } from './Deliver';

type Service = 'inboxkit' | 'mailivery' | 'millionverifier' | 'reoon';
type ServiceState = {
  masked: string;
  state: 'empty' | 'ok' | 'refused' | 'offline';
  info: string | null;
};
type Limit = 'mailboxes' | 'domains' | 'validations' | 'users';
type Organization = {
  id: string;
  name: string;
  email: string | null;
  own: boolean;
  created_at: string;
  last_login_at: string | null;
  plan: {
    state: string;
    admin: boolean;
    name: string | null;
    limits: Record<Limit, number | null>;
  } | null;
  validations: number;
  mailboxes: number;
  purchased: number;
  sent: number;
  ai_cost: number;
};
type Box = {
  id: string;
  organization: string;
  email: string;
  status: string;
  last_error: string | null;
  warmup_error: string | null;
  sent_today: number;
  daily_limit: number;
  dns_score: number;
  warmup_score: string | null;
  warmup_mode: string;
  warmup_day: number;
  managed: boolean;
  purchased: boolean;
  archived: boolean;
};
type Order = {
  id: string;
  organization: string;
  email: string;
  status: string;
  detail: string | null;
  domain_status: string;
  updated_at: string;
};
type Data = {
  insecure: string[];
  services: Record<Service, ServiceState>;
  plansUrl: string;
  limitsUrl: string;
  limitKeys: Record<Limit, string>;
  ai: {
    engine: string;
    provider: string | null;
    modelFast: string;
    modelCopy: string;
    charging: boolean;
    usage: Array<{ model: string; calls: number; cost: number; credits: number }>;
  };
  organizations: Organization[];
  mailboxes: Box[];
  orders: Order[];
};
type Act = (run: () => Promise<string>) => Promise<void>;

const day = (s: string) => new Date(s).toLocaleDateString('pt-BR');
const number = (n: number) => n.toLocaleString('pt-BR');
const of = (used: number, limit: number | null | undefined) =>
  limit === null ? number(used) : `${number(used)} de ${number(limit ?? 0)}`;
const dollars = (n: number) => 'US$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
const engines: Record<string, string> = {
  overroi_vault: 'Chave do OverRoi ID',
  env_fallback: 'Chave reserva do servidor',
  heuristic: 'Sem chave. A IA está em modo básico',
};
const limitNames: [Limit, string][] = [
  ['mailboxes', 'Caixas de e-mail'],
  ['validations', 'Validações por mês'],
  ['users', 'Usuários'],
  ['domains', 'Domínios comprados pelo app por ano'],
];
const planText = (o: Organization) =>
  !o.plan
    ? 'Ainda não consultado'
    : o.plan.admin
      ? 'Administração, sem limites'
      : o.plan.state === 'unlinked'
        ? 'Sem OverRoi ID'
        : o.plan.state === 'none'
          ? 'Sem plano'
          : o.plan.name || 'Ativo';
const orderText = (o: Order) =>
  o.status === 'failed'
    ? 'Falhou'
    : o.status === 'creating'
      ? 'Criando'
      : o.domain_status === 'active'
        ? 'Na fila'
        : 'Esperando o domínio';

export function Platform() {
  const { data, error, reload } = useData<Data>('/api/platform');
  const [notice, say] = useState<{ text: string; bad?: boolean }>();
  const [delivering, deliver] = useState<string | null>(null);

  if (!data)
    return error ? (
      <button className="text-sm text-danger" onClick={reload}>
        {error}
      </button>
    ) : (
      <div className="h-48 animate-pulse bg-line" />
    );

  const act: Act = async (run) => {
    say(undefined);
    try {
      say({ text: await run() });
    } catch (e) {
      say({ text: (e as Error).message, bad: true });
    }
    await reload();
  };
  // Paid every month with nobody paying for it.
  const unpaid = data.organizations.filter((o) => o.purchased > 0 && o.plan && o.plan.state !== 'active');

  return (
    <div className="space-y-6 text-sm">
      <div>
        <h1 className="page-title">Plataforma</h1>
        <p className="text-muted">
          Só você vê esta página. Os clientes não sabem quais serviços estão por trás.
        </p>
      </div>

      {data.insecure.length > 0 && (
        <div role="alert" className="space-y-2 border border-danger bg-negative p-5">
          <h2 className="font-semibold text-danger">Troque as chaves de segurança do servidor</h2>
          <p>
            {data.insecure.join(' e ')} {data.insecure.length > 1 ? 'usam' : 'usa'} o valor de exemplo do
            projeto. Com ele, outra pessoa pode entrar como qualquer usuário ou ler as senhas das caixas.
            Altere no Dokploy e publique de novo.
          </p>
          {data.insecure.includes('CREDENTIALS_ENCRYPTION_KEY') && (
            <p>
              Ao trocar CREDENTIALS_ENCRYPTION_KEY, as senhas das caixas e as chaves abaixo precisam ser
              digitadas de novo.
            </p>
          )}
        </div>
      )}

      {notice && (
        <p
          role={notice.bad ? 'alert' : 'status'}
          className={
            'border px-4 py-3 ' +
            (notice.bad ? 'border-danger bg-negative text-danger' : 'border-line bg-positive')
          }
        >
          {notice.text}
        </p>
      )}

      {unpaid.length > 0 && (
        <p role="alert" className="border border-rule bg-soft px-4 py-3">
          Caixas contratadas sem plano ativo: {unpaid.map((o) => `${o.name} (${o.purchased})`).join(', ')}
          . Elas não enviam, mas renovam todo mês. Cancele em Caixas se o cliente não voltar.
        </p>
      )}

      <section className="sheet space-y-5">
        <div>
          <h2 className="text-base font-semibold text-ink">Serviços</h2>
          <p className="mt-1 text-copy">
            Uma conta em cada um atende todos os clientes. A chave é conferida ao salvar.
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <KeyForm
            name="InboxKit"
            use="Cria as caixas Google"
            service="inboxkit"
            value={data.services.inboxkit}
            act={act}
          />
          <KeyForm
            name="Mailivery"
            use="Aquece as caixas"
            service="mailivery"
            value={data.services.mailivery}
            act={act}
          />
          <KeyForm
            name="MillionVerifier"
            use="Valida os e-mails"
            service="millionverifier"
            value={data.services.millionverifier}
            act={act}
          />
          <KeyForm
            name="Reoon"
            use="Opcional, entra se o MillionVerifier falhar"
            service="reoon"
            value={data.services.reoon}
            act={act}
          />
        </div>
      </section>

      {data.orders.length > 0 && (
        <section className="data-table">
          <div className="border-b border-line px-5 py-4">
            <h2 className="text-base font-semibold text-ink">Caixas em criação</h2>
          </div>
          <ul className="divide-y divide-line">
            {data.orders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0 break-words">
                  <p className="font-semibold text-ink">{o.email}</p>
                  <p className="text-xs text-muted">{o.organization}</p>
                  {o.detail && <p className="mt-1 text-xs text-danger">{o.detail}</p>}
                </div>
                <div className="flex items-center gap-3">
                  <span>{orderText(o)}</span>
                  {(o.detail || o.status === 'failed') && (
                    <button
                      className="btn secondary"
                      onClick={() =>
                        act(async () => {
                          await send('/api/platform', 'PATCH', { retry: o.id });
                          return o.email + ' volta para a fila. O app confere se ela já foi comprada.';
                        })
                      }
                    >
                      Tentar de novo
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="data-table">
        <div className="space-y-2 border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink">Organizações</h2>
          <p className="text-copy">
            Os limites vêm do plano de cada conta no{' '}
            <a className="text-accent underline" href={data.plansUrl} target="_blank" rel="noreferrer">
              OverRoi ID
            </a>
            . Sem plano, a pessoa não envia nem usa a IA.
          </p>
          <details>
            <summary className="cursor-pointer">Nomes dos limites para usar nos planos</summary>
            <p className="mt-2">
              Cadastre cada nome em{' '}
              <a className="text-accent underline" href={data.limitsUrl} target="_blank" rel="noreferrer">
                Limites deste produto
              </a>
              . Depois eles viram campos em cada plano. Um limite que falta no plano vale zero.
            </p>
            <ul className="mt-2 space-y-1">
              {limitNames.map(([key, label]) => (
                <li key={key}>
                  <code className="bg-soft px-1.5 py-0.5 text-xs">{data.limitKeys[key]}</code> {label}
                </li>
              ))}
            </ul>
          </details>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-canvas text-xs text-muted">
              <tr>
                <th className="px-5 py-3">Organização</th>
                <th className="px-4 py-3">Plano</th>
                <th className="px-4 py-3">Caixas</th>
                <th className="px-4 py-3">Validações no ciclo</th>
                <th className="px-4 py-3">Envios</th>
                <th className="px-4 py-3">IA em 30 dias</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.organizations.map((o) => (
                <tr key={o.id}>
                  <td data-label="Organização" className="px-5 py-3">
                    <p className="font-semibold text-ink">{o.name}</p>
                    <p className="break-all text-xs text-muted">
                      {o.own ? 'Sua organização' : o.email} ·{' '}
                      {o.last_login_at
                        ? 'acesso em ' + day(o.last_login_at)
                        : 'desde ' + day(o.created_at)}
                    </p>
                  </td>
                  <td data-label="Plano" className="px-4 py-3">
                    {planText(o)}
                  </td>
                  <td data-label="Caixas" className="whitespace-nowrap px-4 py-3 tabular-nums">
                    {of(o.mailboxes, o.plan?.limits.mailboxes)}
                  </td>
                  <td
                    data-label="Validações no ciclo"
                    className="whitespace-nowrap px-4 py-3 tabular-nums"
                  >
                    {of(o.validations, o.plan?.limits.validations)}
                  </td>
                  <td data-label="Envios" className="px-4 py-3 tabular-nums">
                    {number(o.sent)}
                  </td>
                  <td data-label="IA em 30 dias" className="px-4 py-3 tabular-nums">
                    {dollars(o.ai_cost)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    {!o.own && (
                      <button className="btn secondary whitespace-nowrap" onClick={() => deliver(o.id)}>
                        Entregar caixa pronta
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="data-table">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink">Caixas</h2>
          <p className="mt-1 text-copy">
            As contratadas, as que você entregou e as que usam o aquecimento automático, de todos os
            clientes.
          </p>
        </div>
        {!data.mailboxes.length ? (
          <p className="px-5 py-6 text-muted">Nenhuma caixa ainda.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.mailboxes.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0 break-words">
                  <p className="font-semibold text-ink">{m.email}</p>
                  <p className="text-xs text-muted">
                    {m.organization} · {m.sent_today} de {m.daily_limit} hoje
                    {m.status === 'warming' && ` · dia ${m.warmup_day} de 14`}
                    {m.warmup_score !== null &&
                      ` · ${Math.round(Number(m.warmup_score))}% na caixa de entrada`}
                  </p>
                  {(m.last_error || m.warmup_error) && (
                    <p className="mt-1 text-xs text-danger">
                      {[m.last_error, m.warmup_error].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {m.archived ? 'Cancelando' : <MailboxStatusBadge status={m.status} />}
                  {m.status === 'warming' && (
                    <button
                      className="btn secondary"
                      onClick={() => {
                        if (
                          confirm(
                            `Liberar ${m.email} antes do fim do aquecimento? O risco de cair no spam é maior.`,
                          )
                        )
                          void act(async () => {
                            await send('/api/platform', 'PATCH', { release: m.id });
                            return m.email + ' liberada para campanhas.';
                          });
                      }}
                    >
                      Liberar
                    </button>
                  )}
                  {m.managed && !m.archived && (
                    <button
                      className="btn secondary"
                      onClick={() => {
                        if (
                          confirm(
                            `${m.purchased ? 'Cancelar' : 'Retirar'} ${m.email} de ${m.organization}? Os envios param e a senha é apagada.`,
                          )
                        )
                          void act(async () => {
                            await send('/api/platform/mailboxes?id=' + m.id, 'DELETE');
                            return `${m.email} ${m.purchased ? 'cancelada' : 'retirada'}. As conversas continuam com o cliente.`;
                          });
                      }}
                    >
                      {m.purchased ? 'Cancelar' : 'Retirar'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Inteligência artificial</h2>
          <p className="mt-1 text-copy">
            {engines[data.ai.engine] || data.ai.engine}
            {data.ai.provider && ' · ' + data.ai.provider}. Triagem em {data.ai.modelFast}, escrita em{' '}
            {data.ai.modelCopy}. A chave fica em OverRoi ID › Admin › Chaves de IA.
          </p>
          <p className="mt-1">
            {data.ai.charging
              ? 'O uso desconta créditos do plano de cada conta.'
              : 'O uso não desconta créditos. Para descontar, use OVERROI_ENTITLEMENTS=on no Dokploy.'}
          </p>
        </div>
        {data.ai.usage.length > 0 && (
          <table className="w-full text-left">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-2">Modelo, 30 dias</th>
                <th className="py-2 text-right">Usos</th>
                <th className="py-2 text-right">Créditos</th>
                <th className="py-2 text-right">Custo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {data.ai.usage.map((u) => (
                <tr key={u.model}>
                  <td className="break-all py-2">{u.model}</td>
                  <td className="py-2 text-right">{number(u.calls)}</td>
                  <td className="py-2 text-right">{number(u.credits)}</td>
                  <td className="py-2 text-right">{dollars(u.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {delivering && (
        <Deliver
          organization={data.organizations.find((o) => o.id === delivering)!}
          close={() => deliver(null)}
          done={(text, bad) => {
            deliver(null);
            say({ text, bad });
            void reload();
          }}
        />
      )}
    </div>
  );
}

function KeyForm({
  name,
  use,
  service,
  value,
  act,
}: {
  name: string;
  use: string;
  service: Service;
  value: ServiceState;
  act: Act;
}) {
  const [busy, wait] = useState(false);
  const status = {
    empty: <Badge variant="neutral">Sem chave</Badge>,
    ok: <Badge variant="success">{value.info || 'Ativa'}</Badge>,
    refused: <Badge variant="danger">Chave recusada</Badge>,
    offline: <Badge variant="warning">Não respondeu agora</Badge>,
  }[value.state];
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const key = String(new FormData(form).get('key')).trim();
        if (!key && (value.state === 'empty' || !confirm(`Remover a chave: ${name}?`))) return;
        wait(true);
        await act(async () => {
          await send('/api/platform', 'PATCH', { service, key });
          form.reset();
          return key ? `${name}: chave conferida e salva.` : `${name}: chave removida.`;
        });
        wait(false);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={service}>
          <span className="font-semibold">{name}</span> <span className="text-muted">· {use}</span>
        </label>
        {status}
      </div>
      <div className="flex gap-2">
        <input
          id={service}
          name="key"
          type="password"
          autoComplete="off"
          placeholder={value.masked || 'Cole a chave'}
          className="min-w-0 flex-1 border border-rule bg-white px-3 py-2"
        />
        <button className="btn" disabled={busy}>
          {busy ? 'Conferindo…' : 'Salvar'}
        </button>
      </div>
    </form>
  );
}
