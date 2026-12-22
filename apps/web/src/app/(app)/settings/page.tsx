'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  Link2,
  RefreshCw,
  Save,
  Users,
} from 'lucide-react';
import { OverRoiIdButton } from '@overroi/id-sdk/react';
import '@overroi/id-sdk/assets/button.css';
import { useClientScope } from '@/components/ClientContext';
import { Badge } from '@/components/ui';
import { PlanSection } from './Plan';
import { TeamSection } from './Team';

interface SettingsPayload {
  canManage: boolean;
  operator: boolean;
  organization: {
    id: string;
    name: string;
    slug: string;
    warmup_strategy: string;
  };
  defaultWebhookUrl: string;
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
  aiReady?: boolean;
  usage30d?: Array<{ kind: string; calls: number; credits: number }>;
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
  triage: 'Classificação',
  draft: 'Sugestão de resposta',
  copywriter: 'Escrita de mensagens',
};

function SettingsContent() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [overroi, setOverroi] = useState<OverRoiStatusPayload | null>(null);
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [orgName, setOrgName] = useState('');
  const [defaultWebhookUrl, setDefaultWebhookUrl] = useState('');
  const { refreshClients } = useClientScope();
  // What was typed and not saved survives a reload of the page data.
  const touched = React.useRef(new Set<'name' | 'webhook'>());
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
            ? 'O vínculo com o OverRoi ID está indisponível no momento. Fale com o suporte.'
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
      if (!touched.current.has('name')) setOrgName(json.organization?.name || '');
      if (!touched.current.has('webhook')) setDefaultWebhookUrl(json.defaultWebhookUrl || '');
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
      await Promise.all([load(), refreshClients()]);
    } catch {
      setErrorMsg('Falha de conexão. Tente novamente.');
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
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationName: orgName, defaultWebhookUrl }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(body.error || 'Não foi possível salvar as configurações.');
        return;
      }

      touched.current.clear();
      setSavedMsg('Configurações salvas.');
      await load();
    } catch {
      setErrorMsg('Falha de conexão. Tente novamente.');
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

  const usage = overroi?.usage30d ?? [];
  const calls = usage.reduce((n, u) => n + u.calls, 0);
  const spent = usage.reduce((n, u) => n + u.credits, 0);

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
        <a className="hover:text-accent underline underline-offset-4" href="#plano">
          Plano
        </a>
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
        {data.operator && (
          <Link className="hover:text-accent underline underline-offset-4" href="/platform">
            Plataforma
          </Link>
        )}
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

      <PlanSection />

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
              A IA classifica as respostas, sugere retornos e escreve mensagens. Plano e créditos ficam no
              OverRoi ID.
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

        <dl className="grid gap-5 bg-soft p-5 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">IA</dt>
            <dd className="mt-1">
              <Badge variant={overroi?.aiReady ? 'success' : 'neutral'}>
                {overroi?.aiReady === undefined
                  ? 'Conferindo…'
                  : overroi.aiReady
                    ? 'Ativa'
                    : 'Modo básico'}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Uso em 30 dias</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {calls.toLocaleString('pt-BR')} {calls === 1 ? 'uso' : 'usos'}
              {spent > 0 && ` · ${spent.toLocaleString('pt-BR')} créditos`}
            </dd>
            {usage.length > 0 && (
              <dd className="mt-1 text-xs text-muted">
                {usage.map((u) => `${KIND_LABELS[u.kind] || u.kind}: ${u.calls}`).join(' · ')}
              </dd>
            )}
          </div>
          <div>
            <dt className="text-xs text-muted">Saldo de créditos</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {typeof workspace?.credits === 'number' ? workspace.credits.toLocaleString('pt-BR') : '—'}
            </dd>
          </div>
        </dl>

        {/* Teams & Agency Sync Section */}
        {data.canManage && workspace?.linked && (workspace.teamEnabled || workspace.agencyEnabled) && (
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
              <p className="text-[11px] text-muted">Os créditos de IA saem da conta do dono da equipe.</p>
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
                Traz os clientes da agência e vincula a conta de créditos de cada um.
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
                  onChange={(e) => {
                    touched.current.add('name');
                    setOrgName(e.target.value);
                  }}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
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
                onChange={(e) => {
                  touched.current.add('webhook');
                  setDefaultWebhookUrl(e.target.value);
                }}
                placeholder="https://seusistema.com.br/webhook"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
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
