'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  KeyRound,
  Save,
  Server,
  Shield,
  Sparkles,
} from 'lucide-react';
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

const KIND_LABELS: Record<string, string> = {
  triage: 'Triagem Unibox',
  draft: 'Rascunho Unibox',
  copywriter: 'Copywriter de Fluxos',
};

export default function SettingsPage() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [overroi, setOverroi] = useState<OverRoiStatusPayload | null>(null);
  const [orgName, setOrgName] = useState('');
  const [plan, setPlan] = useState('agency_starter');
  const [millionVerifierApiKey, setMillionVerifierApiKey] = useState('');
  const [reoonApiKey, setReoonApiKey] = useState('');
  const [zapmailApiKey, setZapmailApiKey] = useState('');
  const [maildosoApiKey, setMaildosoApiKey] = useState('');
  const [instantlyApiKey, setInstantlyApiKey] = useState('');
  const [defaultWebhookUrl, setDefaultWebhookUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  async function load() {
    const [settingsRes, overroiRes] = await Promise.all([
      fetch('/api/settings'),
      fetch('/api/overroi/status'),
    ]);
    const json = (await settingsRes.json()) as SettingsPayload;
    setData(json);
    setOrgName(json.organization?.name || '');
    setPlan(json.organization?.plan || 'agency_starter');
    setDefaultWebhookUrl(json.integrations?.defaultWebhookUrl || '');

    if (overroiRes.ok) {
      setOverroi((await overroiRes.json()) as OverRoiStatusPayload);
    }
  }

  useEffect(() => {
    load();
  }, []);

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
          A IA é controlada centralmente pelo Cofre e Roteamento do OverRoi ID. Chaves de infraestrutura
          de e-mail ficam criptografadas (AES-256-GCM) no seu PostgreSQL self-hosted.
        </p>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          {savedMsg}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          <AlertTriangle className="h-4 w-4" />
          {errorMsg}
        </div>
      )}

      {/* OverRoi Ecosystem & Centralized AI Routing Card */}
      <div className="rounded-xl border border-indigo-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600" />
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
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
              SSO &amp; Governança
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge variant={overroi?.oidcEnabled ? 'success' : 'neutral'}>
                {overroi?.oidcEnabled ? 'SSO OIDC On' : 'SSO Off'}
              </Badge>
              <Badge variant={ai?.entitlementsEnabled ? 'success' : 'neutral'}>
                {ai?.entitlementsEnabled ? 'Créditos ID On' : 'Créditos Off'}
              </Badge>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Sessão:{' '}
              <strong>
                {overroi?.linkedToOverRoi ? 'Vinculada ao OverRoi ID' : 'Login local'}
              </strong>
            </p>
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
              US$ {(usage?.costUsd ?? 0).toFixed(4)} • {usage?.chargedCredits ?? 0} créd.
            </p>
          </div>
        </div>

        {usage && usage.breakdown.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700">
              <Cpu className="h-3.5 w-3.5 text-indigo-600" />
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
            <Shield className="h-4 w-4 text-indigo-600" />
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
            <KeyRound className="h-4 w-4 text-indigo-600" />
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
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-slate-900 p-6 text-slate-200">
        <div className="flex items-center gap-2 text-white">
          <Server className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold">Arquitetura Dokploy • Ecossistema OverRoi</h2>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          O OverB2B roda com 4 containers orquestrados via <code>docker-compose.yml</code>:{' '}
          <strong>web</strong> (Next.js standalone + OIDC OverRoi ID), <strong>worker</strong>{' '}
          (BullMQ + ImapFlow + Nodemailer + Warmup + Triagem IA via Cofre OverRoi ID),{' '}
          <strong>postgres</strong> (PostgreSQL 16) e <strong>redis</strong> (Redis 7). Consulte{' '}
          <code>OVERROI-ECOSISTEMA.md</code> para ativar SSO, Cofre de Chaves de IA e cobrança de
          créditos no OverRoi ID.
        </p>
      </div>
    </div>
  );
}
