'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Link2,
  RefreshCw,
  Save,
  Users,
} from 'lucide-react';
import { OverRoiIdButton } from '@overroi/id-sdk/react';
import '@overroi/id-sdk/assets/button.css';
import { Badge } from '@/components/ui';
import { TeamSection } from './Team';

const PLANS: Record<string, string> = {
  agency_starter: 'Agency Starter',
  saas_growth: 'SaaS Growth',
  saas_scale: 'SaaS Scale',
  enterprise: 'Enterprise',
};

interface SettingsPayload {
  canManage: boolean;
  insecure: string[];
  organization: {
    id: string;
    name: string;
    slug: string;
    plan: string;
    warmup_strategy: string;
  };
  integrations: {
    millionVerifierConfigured: boolean;
    millionVerifierMasked: string;
    reoonConfigured: boolean;
    reoonMasked: string;
    zapmailConfigured: boolean;
    zapmailMasked: string;
    maildosoConfigured: boolean;
    maildosoMasked: string;
    instantlyConfigured: boolean;
    instantlyMasked: string;
    defaultWebhookUrl: string;
  };
}

interface OverRoiStatusPayload {
  oidcEnabled: boolean;
  oidcConfigured: boolean;
  appSwitcherEnabled: boolean;
  idUrl: string;
  productSlug: string;
  linkedToOverRoi?: boolean;
  organizationAccountStatus?: string;
  organizationLinkedToOverRoi?: boolean;
  aiStatus?: {
    configuredSource: 'env' | 'id';
    activeEngine: 'overroi_vault' | 'env_fallback' | 'heuristic';
    vaultReachable: boolean;
    vaultStale: boolean;
    activeProvider: string | null;
    availableVaultProviders: string[];
    keyId: string | null;
    keyUpdatedAt: string | null;
    modelFast: string;
    modelCopy: string;
    entitlementsEnabled: boolean;
    backchannelLogoutEnabled: boolean;
    teamEnabled: boolean;
    agencyEnabled: boolean;
    overAssistEnabled: boolean;
    botApiEnabled: boolean;
  };
  usage30d?: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    chargedCredits: number;
    breakdown: Array<{
      kind: string;
      model: string;
      keySource: string;
      calls: number;
      costUsd: number;
    }>;
  };
}

interface WorkspacePayload {
  linked: boolean;
  teamEnabled: boolean;
  agencyEnabled: boolean;
  payerSub: string | null;
  credits: number | null;
  monthlyCredits: number | null;
  plans: Array<{ plan: string; name: string; status: string; until: string }>;
  team: { id: string; ownerSub: string; maxMembers: number; ended: boolean } | null;
  teamMembersCount: number;
  agency: {
    staff: boolean;
    house: string | null;
    allClients: boolean;
    partial: boolean;
    clients: Array<{ sub: string; label: string; since: string }>;
  } | null;
}

const KIND_LABELS: Record<string, string> = {
  triage: 'Triagem Unibox',
  draft: 'Rascunho Unibox',
  copywriter: 'Copywriter de Fluxos',
};

function SettingsContent() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [overroi, setOverroi] = useState<OverRoiStatusPayload | null>(null);
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [orgName, setOrgName] = useState('');
  const [millionVerifierApiKey, setMillionVerifierApiKey] = useState('');
  const [reoonApiKey, setReoonApiKey] = useState('');
  const [zapmailApiKey, setZapmailApiKey] = useState('');
  const [maildosoApiKey, setMaildosoApiKey] = useState('');
  const [instantlyApiKey, setInstantlyApiKey] = useState('');
  const [defaultWebhookUrl, setDefaultWebhookUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (searchParams.get('overroi_linked') === '1') {
      setSavedMsg('Conta vinculada ao OverRoi ID com sucesso!');
    }
    const err = searchParams.get('overroi_error');
    if (err) {
      setErrorMsg(
        err === 'identity_mismatch'
          ? 'Esta conta OverRoi ID já está vinculada a outro usuário.'
          : err === 'not_configured'
            ? 'Configure OVERROI_ID_CLIENT_ID e OVERROI_ID_CLIENT_SECRET no Dokploy para concluir o vínculo.'
            : 'Não foi possível concluir o vínculo com o OverRoi ID.',
      );
    }
  }, [searchParams]);

  const currentLoad = React.useRef<AbortController | null>(null);
  async function load() {
    currentLoad.current?.abort();
    const controller = new AbortController();
    currentLoad.current = controller;
    const { signal } = controller;
    // Remote integrations may take seconds. The local form is independent of them.
    function optional<T>(url: string, apply: (value: T) => void) {
      void fetch(url, { signal })
        .then(async (res) => {
          if (!res.ok) return;
          const value: T = await res.json();
          if (!signal.aborted) apply(value);
        })
        .catch(() => {});
    }
    optional<OverRoiStatusPayload>('/api/overroi/status', setOverroi);
    optional<WorkspacePayload>('/api/overroi/workspace', setWorkspace);
    try {
      const settings = await fetch('/api/settings', { signal });
      if (!settings.ok) throw new Error();
      const json: SettingsPayload = await settings.json();
      if (signal.aborted) return;
      setData(json);
      setOrgName(json.organization?.name || '');
      setDefaultWebhookUrl(json.integrations?.defaultWebhookUrl || '');
    } catch {
      if (!signal.aborted) setErrorMsg('Não foi possível carregar as configurações.');
    }
  }

  useEffect(() => {
    void load();
    return () => currentLoad.current?.abort();
  }, []);

  async function handleSyncWorkspace(action: 'sync_agency_clients' | 'sync_team_payer') {
    setSyncing(true);
    setSavedMsg('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/overroi/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const body = (await res.json()) as {
        error?: string;
        created?: number;
        updated?: number;
        total?: number;
      };
      if (!res.ok) {
        setErrorMsg(body.error || 'Falha na sincronização com o OverRoi ID.');
        return;
      }
      if (action === 'sync_agency_clients') {
        setSavedMsg(
          `Clientes da Agência OverRoi sincronizados: ${body.created ?? 0} criados, ${body.updated ?? 0} atualizados.`,
        );
      } else {
        setSavedMsg('Pagador da equipe OverRoi ID sincronizado na organização!');
      }
      await load();
    } finally {
      setSyncing(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    setErrorMsg('');
    try {
      const payload: Record<string, string> = {
        organizationName: orgName,
        defaultWebhookUrl,
      };
      if (millionVerifierApiKey) payload.millionVerifierApiKey = millionVerifierApiKey;
      if (reoonApiKey) payload.reoonApiKey = reoonApiKey;
      if (zapmailApiKey) payload.zapmailApiKey = zapmailApiKey;
      if (maildosoApiKey) payload.maildosoApiKey = maildosoApiKey;
      if (instantlyApiKey) payload.instantlyApiKey = instantlyApiKey;

      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(body.error || 'Não foi possível salvar as configurações.');
        return;
      }

      setMillionVerifierApiKey('');
      setReoonApiKey('');
      setZapmailApiKey('');
      setMaildosoApiKey('');
      setInstantlyApiKey('');
      setSavedMsg('Configurações salvas e criptografadas com sucesso!');
      await load();
    } finally {
      setSaving(false);
    }
  }

  if (!data) {
    if (errorMsg)
      return (
        <div role="alert">
          {errorMsg}{' '}
          <button
            className="underline"
            onClick={() => {
              setErrorMsg('');
              void load();
            }}
          >
            Tentar de novo
          </button>
        </div>
      );
    return <div className="h-48 animate-pulse bg-line" />;
  }

  const integ = data.integrations;
  const ai = overroi?.aiStatus;
  const usage = overroi?.usage30d;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Organização</h1>
        <p className="text-sm text-muted">Alterações nesta página valem para toda a organização.</p>
      </div>

      <nav
        aria-label="Seções de configurações"
        className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-medium"
      >
        {data.canManage && (
          <a className="hover:text-accent underline underline-offset-4" href="#equipe">
            Equipe
          </a>
        )}
        <a className="hover:text-accent underline underline-offset-4" href="#overroi">
          OverRoi ID
        </a>
        <a className="hover:text-accent underline underline-offset-4" href="#organizacao">
          Organização
        </a>
        <a className="hover:text-accent underline underline-offset-4" href="#provedores">
          Provedores
        </a>
      </nav>
      {savedMsg && (
        <div className="flex items-center gap-2 border border-line bg-positive px-4 py-3 text-sm font-medium text-accent">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {savedMsg}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 border border-line bg-negative px-4 py-3 text-sm font-medium text-danger">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {data.insecure.length > 0 && (
        <div role="alert" className="border border-danger bg-negative p-5 space-y-2 text-sm">
          <h2 className="font-semibold text-danger">Troque as chaves de segurança do servidor</h2>
          <p>
            {data.insecure.join(' e ')} {data.insecure.length > 1 ? 'usam' : 'usa'} o valor de exemplo do
            projeto. Com ele, outra pessoa pode entrar como qualquer usuário ou ler as senhas das caixas.
            Altere no Dokploy e publique de novo.
          </p>
          {data.insecure.includes('CREDENTIALS_ENCRYPTION_KEY') && (
            <p>
              Ao trocar CREDENTIALS_ENCRYPTION_KEY, as senhas das caixas e as chaves de provedores
              precisam ser digitadas de novo.
            </p>
          )}
        </div>
      )}

      {data.canManage && <TeamSection />}

      {/* Account Link CTA when logged in locally and not yet linked to OverRoi ID */}
      {overroi?.oidcEnabled && !overroi.linkedToOverRoi && (
        <div className="border border-rule bg-soft/60 p-5 space-y-3">
          <div className="flex items-center gap-2 text-ink">
            <Link2 className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold">Vincular sua conta ao OverRoi ID</h2>
          </div>
          <p className="text-xs leading-relaxed text-copy">
            Você entrou com e-mail e senha local. Vincule sua sessão ao seu <strong>OverRoi ID</strong>{' '}
            para ativar login único (SSO), cobrança centralizada de créditos de IA, Equipes, Agência e
            acesso por Bots.
          </p>
          <div className="max-w-xs">
            <OverRoiIdButton
              theme="light"
              label="Vincular ao OverRoi ID"
              subtitle={false}
              divider={false}
              href="/api/auth/overroi/link"
            />
          </div>
        </div>
      )}

      {/* OverRoi Ecosystem & Centralized AI Routing Card */}
      <div id="overroi" className="sheet space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-ink">OverRoi ID e uso de IA</h2>
            </div>
            <p className="mt-1 text-xs text-muted">
              Chaves de provedor (OpenRouter / OpenAI / DeepSeek), tetos de gasto em dólar e créditos de
              IA são gerenciados exclusivamente em <strong>OverRoi ID › Admin › Chaves de IA</strong>.
              Nenhuma chave de IA é salva no OverB2B.
            </p>
          </div>

          {overroi?.idUrl && (
            <a
              href={overroi.idUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 border border-rule bg-soft px-3 py-1.5 text-xs font-semibold text-accent hover:bg-line"
            >
              Abrir OverRoi ID
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        <div className="grid gap-5 bg-soft p-5 sm:grid-cols-2 xl:grid-cols-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Motor de IA</p>
            <div className="mt-1.5 flex items-center gap-2">
              <Badge
                variant={
                  ai?.activeEngine === 'overroi_vault'
                    ? 'success'
                    : ai?.activeEngine === 'env_fallback'
                      ? 'info'
                      : 'warning'
                }
              >
                {ai?.activeEngine === 'overroi_vault'
                  ? ai.vaultStale
                    ? 'Cofre OverRoi (Cache)'
                    : 'Cofre OverRoi ID'
                  : ai?.activeEngine === 'env_fallback'
                    ? 'Reserva Env'
                    : 'Heurística local'}
              </Badge>
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              Provedor: <strong>{ai?.activeProvider || 'nenhum'}</strong>
            </p>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Modelos de IA</p>
            <div className="mt-1.5 space-y-1 text-[11px] text-copy">
              <div className="truncate" title={ai?.modelFast}>
                Triagem: <code className="font-mono text-xs">{ai?.modelFast || '—'}</code>
              </div>
              <div className="truncate" title={ai?.modelCopy}>
                Copy/Draft: <code className="font-mono text-xs">{ai?.modelCopy || '—'}</code>
              </div>
            </div>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Integrações</p>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
              <Badge variant={overroi?.oidcConfigured && overroi?.oidcEnabled ? 'success' : 'warning'}>
                {overroi?.oidcConfigured && overroi?.oidcEnabled ? 'SSO Ativo' : 'SSO pendente'}
              </Badge>
              <Badge variant={ai?.entitlementsEnabled ? 'success' : 'neutral'}>
                {ai?.entitlementsEnabled ? 'Créditos ativos' : 'Créditos inativos'}
              </Badge>
              <Badge variant={ai?.overAssistEnabled ? 'success' : 'neutral'}>
                {ai?.overAssistEnabled ? 'OverAssist' : 'Assist inativo'}
              </Badge>
              <Badge variant={ai?.botApiEnabled ? 'success' : 'neutral'}>
                {ai?.botApiEnabled ? 'Bot API' : 'Bots inativos'}
              </Badge>
            </div>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Consumo IA (30d)
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-ink">
              {usage?.calls ?? 0} <span className="text-xs font-normal text-muted">chamadas</span>
            </p>
            <p className="text-[11px] tabular-nums text-muted">
              US$ {(usage?.costUsd ?? 0).toFixed(4)} •{' '}
              {workspace?.credits !== null && workspace?.credits !== undefined
                ? `Saldo: ${workspace.credits} créd.`
                : `${usage?.chargedCredits ?? 0} créd.`}
            </p>
          </div>
        </div>

        {/* Teams & Agency Sync Section */}
        {workspace?.linked && (workspace.teamEnabled || workspace.agencyEnabled) && (
          <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
            <div className="border border-line bg-canvas/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Users className="h-3.5 w-3.5 text-accent" />
                  Equipe OverRoi ID
                </span>
                <Badge variant={workspace.team ? 'success' : 'neutral'}>
                  {workspace.team ? `${workspace.teamMembersCount} membros` : 'Individual'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted">
                Pagador de créditos resolvido:{' '}
                <code className="font-mono text-xs">
                  {workspace.payerSub ? `${workspace.payerSub.slice(0, 12)}…` : '—'}
                </code>
              </p>
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSyncWorkspace('sync_team_payer')}
                className="inline-flex items-center gap-1.5 border border-rule bg-white px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-canvas disabled:opacity-60"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                Sincronizar Pagador da Equipe
              </button>
            </div>

            <div className="border border-line bg-canvas/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Building2 className="h-3.5 w-3.5 text-accent" />
                  Agência OverRoi ID
                </span>
                <Badge variant={workspace.agency?.staff ? 'success' : 'neutral'}>
                  {workspace.agency?.staff
                    ? `${workspace.agency.clients.length} clientes`
                    : 'Sem perfil agência'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted">
                Sincroniza clientes da casa e vincula cada carteira <code>payer_overroi_sub</code>.
              </p>
              <button
                type="button"
                disabled={syncing || !workspace.agency?.staff}
                onClick={() => handleSyncWorkspace('sync_agency_clients')}
                className="inline-flex items-center gap-1.5 border border-rule bg-white px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-canvas disabled:opacity-60"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                Importar Clientes da Agência
              </button>
            </div>
          </div>
        )}

        {usage && usage.breakdown.length > 0 && (
          <div className="overflow-hidden border border-line">
            <div className="flex items-center gap-2 border-b border-line bg-canvas px-3.5 py-2 text-xs font-semibold text-copy">
              <Cpu className="h-3.5 w-3.5 text-accent" />
              Detalhamento de Roteamento de IA (últimos 30 dias)
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-white text-[11px] uppercase text-muted">
                <tr>
                  <th className="px-3.5 py-2">Função</th>
                  <th className="px-3.5 py-2">Modelo</th>
                  <th className="px-3.5 py-2">Origem</th>
                  <th className="px-3.5 py-2 text-right">Chamadas</th>
                  <th className="px-3.5 py-2 text-right">Custo (US$)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-white">
                {usage.breakdown.map((row, idx) => (
                  <tr key={`${row.kind}-${row.model}-${idx}`}>
                    <td className="px-3.5 py-2 font-medium text-ink">
                      {KIND_LABELS[row.kind] || row.kind}
                    </td>
                    <td className="px-3.5 py-2 font-mono text-[11px] text-copy">{row.model}</td>
                    <td className="px-3.5 py-2 text-muted">
                      {row.keySource === 'overroi_vault'
                        ? 'Cofre OverRoi ID'
                        : row.keySource === 'heuristic'
                          ? 'Heurística local'
                          : 'Reserva Env'}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-copy">{row.calls}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-copy">
                      {row.costUsd.toFixed(5)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <form onSubmit={handleSave}>
        <fieldset disabled={!data.canManage} className="space-y-6 min-w-0">
          {!data.canManage && (
            <p className="text-sm text-copy">Somente administradores alteram estas configurações.</p>
          )}
          <div id="organizacao" className="sheet space-y-4">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-ink">Organização</h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="nome-da-organizacao"
                  className="mb-1 block text-xs font-semibold text-copy"
                >
                  Nome da organização
                </label>
                <input
                  id="nome-da-organizacao"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold text-copy">Plano</p>
                <p id="plano" className="py-2 text-sm">
                  {PLANS[data.organization.plan] || data.organization.plan}
                </p>
              </div>
            </div>

            <div>
              <label htmlFor="lead-webhook" className="mb-1 block text-xs font-semibold text-copy">
                Webhook de leads interessados (HTTPS)
              </label>
              <input
                type="url"
                id="lead-webhook"
                value={defaultWebhookUrl}
                onChange={(e) => setDefaultWebhookUrl(e.target.value)}
                placeholder="https://seu-n8n-no-dokploy.com/webhook/overb2b"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div id="provedores" className="sheet space-y-4">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-ink">Provedores de e-mail e validação</h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="millionverifier-api-key" className="text-xs font-semibold text-copy">
                    MillionVerifier API Key
                  </label>
                  <Badge variant={integ.millionVerifierConfigured ? 'success' : 'neutral'}>
                    {integ.millionVerifierConfigured ? 'Ativo' : 'DNS Nativo'}
                  </Badge>
                </div>
                <input
                  id="millionverifier-api-key"
                  type="password"
                  value={millionVerifierApiKey}
                  onChange={(e) => setMillionVerifierApiKey(e.target.value)}
                  placeholder={integ.millionVerifierMasked || 'Cole para validação profunda'}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="reoon-api-key" className="text-xs font-semibold text-copy">
                    Reoon API Key
                  </label>
                  <Badge variant={integ.reoonConfigured ? 'success' : 'neutral'}>
                    {integ.reoonConfigured ? 'Ativo' : 'Não configurado'}
                  </Badge>
                </div>
                <input
                  id="reoon-api-key"
                  type="password"
                  value={reoonApiKey}
                  onChange={(e) => setReoonApiKey(e.target.value)}
                  placeholder={integ.reoonMasked || 'Opcional'}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="zapmail-api-key-google-m365"
                    className="text-xs font-semibold text-copy"
                  >
                    Zapmail API Key (Google/M365)
                  </label>
                  <Badge variant={integ.zapmailConfigured ? 'success' : 'neutral'}>
                    {integ.zapmailConfigured ? 'Ativo' : 'Não configurado'}
                  </Badge>
                </div>
                <input
                  id="zapmail-api-key-google-m365"
                  type="password"
                  value={zapmailApiKey}
                  onChange={(e) => setZapmailApiKey(e.target.value)}
                  placeholder={integ.zapmailMasked || 'Provisionamento 1-clique'}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="maildoso-api-key-smtp" className="text-xs font-semibold text-copy">
                    Maildoso API Key (SMTP)
                  </label>
                  <Badge variant={integ.maildosoConfigured ? 'success' : 'neutral'}>
                    {integ.maildosoConfigured ? 'Ativo' : 'Não configurado'}
                  </Badge>
                </div>
                <input
                  id="maildoso-api-key-smtp"
                  type="password"
                  value={maildosoApiKey}
                  onChange={(e) => setMaildosoApiKey(e.target.value)}
                  placeholder={integ.maildosoMasked || 'Provisionamento 1-clique'}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="instantly-api-v2-ponte-warmup-fase-1"
                    className="text-xs font-semibold text-copy"
                  >
                    Instantly API v2 (Ponte Warmup Fase 1)
                  </label>
                  <Badge variant={integ.instantlyConfigured ? 'success' : 'neutral'}>
                    {integ.instantlyConfigured ? 'Ativo' : 'Pool Nativo'}
                  </Badge>
                </div>
                <input
                  id="instantly-api-v2-ponte-warmup-fase-1"
                  type="password"
                  value={instantlyApiKey}
                  onChange={(e) => setInstantlyApiKey(e.target.value)}
                  placeholder={integ.instantlyMasked || 'Opcional para modo híbrido'}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button type="submit" disabled={saving} className="btn disabled:opacity-60">
                <Save className="h-4 w-4" />
                {saving ? 'Salvando…' : 'Salvar configurações'}
              </button>
            </div>
          </div>
        </fieldset>
      </form>

      <details className="border-t border-line py-4 text-sm">
        <summary className="font-semibold">Informações técnicas do ambiente</summary>
        <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted">
          O OverB2B roda com 4 containers via <code>docker-compose.yml</code> (<strong>web</strong>,{' '}
          <strong>worker</strong>, <strong>postgres</strong> e <strong>redis</strong>), integrado ao
          OverRoi ID (SSO OIDC + Back-Channel Logout + Cofre de IA + Créditos + Equipes/Agência), overlay{' '}
          <strong>OverAssist</strong> e porta de automação <strong>Bot API / MCP</strong> em{' '}
          <code>/overroi/v1</code>. Consulte <code>OVERROI-ECOSISTEMA.md</code>.
        </p>
      </details>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="h-48 animate-pulse bg-line" />}>
      <SettingsContent />
    </Suspense>
  );
}
