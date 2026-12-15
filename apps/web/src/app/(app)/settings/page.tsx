'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Bot,
  Building2,
  CheckCircle2,
  Cpu,
  ExternalLink,
  KeyRound,
  Link2,
  RefreshCw,
  Save,
  Server,
  Shield,
  Sparkles,
  Users,
} from 'lucide-react';
import { OverRoiIdButton } from '@overroi/id-sdk/react';
import '@overroi/id-sdk/assets/button.css';
import { Badge } from '@/components/ui';

interface SettingsPayload {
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
  const [plan, setPlan] = useState('agency_starter');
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

  async function load() {
    const [settingsRes, overroiRes, wsRes] = await Promise.all([
      fetch('/api/settings'),
      fetch('/api/overroi/status'),
      fetch('/api/overroi/workspace'),
    ]);
    const json = (await settingsRes.json()) as SettingsPayload;
    setData(json);
    setOrgName(json.organization?.name || '');
    setPlan(json.organization?.plan || 'agency_starter');
    setDefaultWebhookUrl(json.integrations?.defaultWebhookUrl || '');

    if (overroiRes.ok) {
      setOverroi((await overroiRes.json()) as OverRoiStatusPayload);
    }
    if (wsRes.ok) {
      setWorkspace((await wsRes.json()) as WorkspacePayload);
    }
  }

  useEffect(() => {
    load();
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
        plan,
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
    return <div className="h-48 animate-pulse rounded-xl bg-slate-200" />;
  }

  const integ = data.integrations;
  const ai = overroi?.aiStatus;
  const usage = overroi?.usage30d;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Configurações &amp; Ecossistema OverRoi
        </h1>
        <p className="text-sm text-slate-500">
          Identidade SSO, Equipes, Agência, OverAssist, Bot API e roteamento central de IA governados
          pelo OverRoi ID.
        </p>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {savedMsg}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {/* Account Link CTA when logged in locally and not yet linked to OverRoi ID */}
      {overroi?.oidcEnabled && !overroi.linkedToOverRoi && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sky-900">
            <Link2 className="h-4 w-4 text-[#0369A1]" />
            <h2 className="text-sm font-semibold">Vincular sua conta ao OverRoi ID</h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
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
      <div className="rounded-xl border border-sky-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#0369A1]" />
              <h2 className="text-base font-semibold text-slate-900">
                OverRoi ID &amp; Roteamento Central de IA
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Chaves de provedor (OpenRouter / OpenAI / DeepSeek), tetos de gasto em dólar e créditos de
              IA são gerenciados exclusivamente em{' '}
              <strong>OverRoi ID › Admin › Chaves de IA</strong>. Nenhuma chave de IA é salva no
              OverB2B.
            </p>
          </div>

          {overroi?.idUrl && (
            <a
              href={overroi.idUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0369A1] hover:bg-sky-100"
            >
              Abrir OverRoi ID
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Motor de IA Ativo
            </p>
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
                    : 'Heurística Local'}
              </Badge>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Provedor: <strong>{ai?.activeProvider || 'nenhum'}</strong>
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Modelos Roteados
            </p>
            <div className="mt-1.5 space-y-1 text-[11px] text-slate-700">
              <div className="truncate" title={ai?.modelFast}>
                Triagem: <code className="font-mono text-[10px]">{ai?.modelFast || '—'}</code>
              </div>
              <div className="truncate" title={ai?.modelCopy}>
                Copy/Draft: <code className="font-mono text-[10px]">{ai?.modelCopy || '—'}</code>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Superfícies do Ecossistema
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <Badge variant={overroi?.oidcConfigured && overroi?.oidcEnabled ? 'success' : 'warning'}>
                {overroi?.oidcConfigured && overroi?.oidcEnabled ? 'SSO Ativo' : 'SSO Pendente'}
              </Badge>
              <Badge variant={ai?.entitlementsEnabled ? 'success' : 'neutral'}>
                {ai?.entitlementsEnabled ? 'Créditos On' : 'Créditos Off'}
              </Badge>
              <Badge variant={ai?.overAssistEnabled ? 'success' : 'neutral'}>
                {ai?.overAssistEnabled ? 'OverAssist' : 'Assist Off'}
              </Badge>
              <Badge variant={ai?.botApiEnabled ? 'success' : 'neutral'}>
                {ai?.botApiEnabled ? 'Bot API' : 'Bots Off'}
              </Badge>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Consumo IA (30d)
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {usage?.calls ?? 0}{' '}
              <span className="text-xs font-normal text-slate-500">chamadas</span>
            </p>
            <p className="text-[11px] tabular-nums text-slate-500">
              US$ {(usage?.costUsd ?? 0).toFixed(4)} •{' '}
              {workspace?.credits !== null && workspace?.credits !== undefined
                ? `Saldo: ${workspace.credits} créd.`
                : `${usage?.chargedCredits ?? 0} créd.`}
            </p>
          </div>
        </div>

        {/* Teams & Agency Sync Section */}
        {workspace?.linked && (workspace.teamEnabled || workspace.agencyEnabled) && (
          <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Users className="h-3.5 w-3.5 text-[#0369A1]" />
                  Equipe OverRoi ID
                </span>
                <Badge variant={workspace.team ? 'success' : 'neutral'}>
                  {workspace.team ? `${workspace.teamMembersCount} membros` : 'Individual'}
                </Badge>
              </div>
              <p className="text-[11px] text-slate-500">
                Pagador de créditos resolvido:{' '}
                <code className="font-mono text-[10px]">
                  {workspace.payerSub ? `${workspace.payerSub.slice(0, 12)}…` : '—'}
                </code>
              </p>
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSyncWorkspace('sync_team_payer')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                Sincronizar Pagador da Equipe
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Building2 className="h-3.5 w-3.5 text-[#0369A1]" />
                  Agência OverRoi ID
                </span>
                <Badge variant={workspace.agency?.staff ? 'success' : 'neutral'}>
                  {workspace.agency?.staff
                    ? `${workspace.agency.clients.length} clientes`
                    : 'Sem perfil agência'}
                </Badge>
              </div>
              <p className="text-[11px] text-slate-500">
                Sincroniza clientes da casa e vincula cada carteira <code>payer_overroi_sub</code>.
              </p>
              <button
                type="button"
                disabled={syncing || !workspace.agency?.staff}
                onClick={() => handleSyncWorkspace('sync_agency_clients')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                Importar Clientes da Agência
              </button>
            </div>
          </div>
        )}

        {usage && usage.breakdown.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700">
              <Cpu className="h-3.5 w-3.5 text-[#0369A1]" />
              Detalhamento de Roteamento de IA (últimos 30 dias)
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-white text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-3.5 py-2">Função</th>
                  <th className="px-3.5 py-2">Modelo</th>
                  <th className="px-3.5 py-2">Origem</th>
                  <th className="px-3.5 py-2 text-right">Chamadas</th>
                  <th className="px-3.5 py-2 text-right">Custo (US$)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {usage.breakdown.map((row, idx) => (
                  <tr key={`${row.kind}-${row.model}-${idx}`}>
                    <td className="px-3.5 py-2 font-medium text-slate-800">
                      {KIND_LABELS[row.kind] || row.kind}
                    </td>
                    <td className="px-3.5 py-2 font-mono text-[11px] text-slate-600">
                      {row.model}
                    </td>
                    <td className="px-3.5 py-2 text-slate-500">
                      {row.keySource === 'overroi_vault' ? 'Cofre OverRoi ID' : 'Reserva Env'}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-slate-700">
                      {row.calls}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-slate-700">
                      {row.costUsd.toFixed(5)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#0369A1]" />
            <h2 className="text-base font-semibold text-slate-900">Organização / Tenant</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Nome da Organização
              </label>
              <input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Modo / Plano SaaS
              </label>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="agency_starter">Agency Starter (Multi-cliente)</option>
                <option value="saas_growth">SaaS Growth</option>
                <option value="saas_scale">SaaS Scale</option>
                <option value="enterprise">Enterprise</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Webhook Padrão de Leads Quentes (HTTPS obrigatório — Slack / WhatsApp / n8n)
            </label>
            <input
              type="url"
              value={defaultWebhookUrl}
              onChange={(e) => setDefaultWebhookUrl(e.target.value)}
              placeholder="https://seu-n8n-no-dokploy.com/webhook/overb2b"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#0369A1]" />
            <h2 className="text-base font-semibold text-slate-900">
              Provedores de Infraestrutura de E-mail (Opcionais)
            </h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  MillionVerifier API Key
                </label>
                <Badge variant={integ.millionVerifierConfigured ? 'success' : 'neutral'}>
                  {integ.millionVerifierConfigured ? 'Ativo' : 'DNS Nativo'}
                </Badge>
              </div>
              <input
                type="password"
                value={millionVerifierApiKey}
                onChange={(e) => setMillionVerifierApiKey(e.target.value)}
                placeholder={integ.millionVerifierMasked || 'Cole para validação profunda'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">Reoon API Key</label>
                <Badge variant={integ.reoonConfigured ? 'success' : 'neutral'}>
                  {integ.reoonConfigured ? 'Ativo' : 'Não configurado'}
                </Badge>
              </div>
              <input
                type="password"
                value={reoonApiKey}
                onChange={(e) => setReoonApiKey(e.target.value)}
                placeholder={integ.reoonMasked || 'Opcional'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Zapmail API Key (Google/M365)
                </label>
                <Badge variant={integ.zapmailConfigured ? 'success' : 'neutral'}>
                  {integ.zapmailConfigured ? 'Ativo' : 'Não configurado'}
                </Badge>
              </div>
              <input
                type="password"
                value={zapmailApiKey}
                onChange={(e) => setZapmailApiKey(e.target.value)}
                placeholder={integ.zapmailMasked || 'Provisionamento 1-clique'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Maildoso API Key (SMTP)
                </label>
                <Badge variant={integ.maildosoConfigured ? 'success' : 'neutral'}>
                  {integ.maildosoConfigured ? 'Ativo' : 'Não configurado'}
                </Badge>
              </div>
              <input
                type="password"
                value={maildosoApiKey}
                onChange={(e) => setMaildosoApiKey(e.target.value)}
                placeholder={integ.maildosoMasked || 'Provisionamento 1-clique'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Instantly API v2 (Ponte Warmup Fase 1)
                </label>
                <Badge variant={integ.instantlyConfigured ? 'success' : 'neutral'}>
                  {integ.instantlyConfigured ? 'Ativo' : 'Pool Nativo'}
                </Badge>
              </div>
              <input
                type="password"
                value={instantlyApiKey}
                onChange={(e) => setInstantlyApiKey(e.target.value)}
                placeholder={integ.instantlyMasked || 'Opcional para modo híbrido'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0369A1] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#075985] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-slate-900 p-6 text-slate-200 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-white">
            <Server className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold">Arquitetura Dokploy • Ecossistema OverRoi</h2>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-sky-300">
            <Bot className="h-3 w-3" /> /overroi/v1
          </span>
        </div>
        <p className="text-xs leading-relaxed text-slate-400">
          O OverB2B roda com 4 containers via <code>docker-compose.yml</code> (<strong>web</strong>,{' '}
          <strong>worker</strong>, <strong>postgres</strong> e <strong>redis</strong>), integrado ao
          OverRoi ID (SSO OIDC + Back-Channel Logout + Cofre de IA + Créditos + Equipes/Agência),
          overlay <strong>OverAssist</strong> e porta de automação <strong>Bot API / MCP</strong> em{' '}
          <code>/overroi/v1</code>. Consulte <code>OVERROI-ECOSISTEMA.md</code>.
        </p>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="h-48 animate-pulse rounded-xl bg-slate-200" />}>
      <SettingsContent />
    </Suspense>
  );
}
