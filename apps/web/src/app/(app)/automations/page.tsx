'use client';
import { CampaignNav } from '@/components/SectionNav';

import React, { useEffect, useState } from 'react';
import { send, useData } from '@/lib/data';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Copy, Pause, Play, Plus, Trash2, Workflow } from 'lucide-react';
import { AUTOMATION_PRESETS, type PresetKey } from '@overb2b/core/automations';
import { useClientScope } from '@/components/ClientContext';
import { Badge, Modal } from '@/components/ui';
import { TRIGGER_KIND_LABEL } from './graph-helpers';

interface AutomationListItem {
  id: string;
  client_id: string;
  client_name: string;
  name: string;
  description: string;
  status: string;
  version: number;
  trigger_kind: string;
  node_count: number;
  active_runs: number;
  entered_count: number;
  completed_count: number;
  goal_count: number;
  updated_at: string;
}

export default function AutomationsPage() {
  const router = useRouter();
  const { clients, selectedClientId, canManage } = useClientScope();
  const { data, error: failed, reload: load } = useData<{ automations: AutomationListItem[] }>(
    '/api/automations' + (selectedClientId ? '?clientId=' + selectedClientId : ''),
  );
  const items = data?.automations || [];
  const loading = !data;

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<PresetKey | null>(null);
  const [newName, setNewName] = useState('');
  const [newClientId, setNewClientId] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [notice, warn] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('new') === '1') {
      router.replace('/automations');
      openCreate(null);
    }
  }, [router]);

  function openCreate(preset: PresetKey | null) {
    setSelectedPreset(preset);
    const meta = AUTOMATION_PRESETS.find((p) => p.key === preset);
    setNewName(meta ? meta.name : '');
    setNewClientId(selectedClientId || '');
    setError('');
    setCreateOpen(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const targetClient = newClientId || selectedClientId;
    if (!targetClient) {
      setError('Crie pelo menos um cliente antes de montar um fluxo.');
      return;
    }
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: targetClient,
          name: newName.trim() || 'Nova Sequência B2B',
          presetKey: selectedPreset || undefined,
        }),
      });
      const data = (await res.json()) as { automation?: { id: string }; error?: string };
      if (!res.ok || !data.automation) {
        setError(data.error || 'Erro ao criar fluxo.');
        return;
      }
      setCreateOpen(false);
      router.push(`/automations/${data.automation.id}`);
    } catch {
      setError('Falha de conexão. Tente novamente.');
    } finally {
      setCreating(false);
    }
  }

  async function toggleStatus(item: AutomationListItem, e: React.MouseEvent) {
    e.stopPropagation();
    const next = item.status === 'active' ? 'paused' : 'active';
    if (
      next === 'active' &&
      !confirm(
        'Ativar ' +
          item.name +
          ' para ' +
          item.client_name +
          '? Os contatos inscritos poderão receber mensagens.',
      )
    )
      return;
    warn('');
    try {
      await send(`/api/automations/${item.id}/status`, 'POST', { status: next });
    } catch (e) {
      warn(item.name + ' · ' + (e as Error).message);
    }
    await load();
  }

  async function handleDuplicate(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    warn('');
    try {
      const copy = await send<{ automation: { id: string } }>(`/api/automations/${id}/duplicate`, 'POST');
      router.push(`/automations/${copy.automation.id}`);
    } catch (e) {
      warn((e as Error).message);
    }
  }

  async function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (
      !confirm(
        'Excluir este fluxo? Quem está nele para de receber mensagens. Se ele já enviou, o histórico fica guardado.',
      )
    )
      return;
    warn('');
    try {
      await send(`/api/automations/${id}`, 'DELETE');
    } catch (e) {
      warn((e as Error).message);
    }
    await load();
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Campanhas</h1>
        </div>
        <button onClick={() => openCreate(null)} className="btn">
          <Plus className="h-4 w-4" />
          Novo fluxo
        </button>
      </div>
      <CampaignNav />

      {notice && (
        <p role="alert" className="bg-negative px-4 py-3 text-sm text-danger">
          {notice}
        </p>
      )}

      {/* Existing Automations Table */}
      <div className="data-table">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-sm font-bold text-ink">Meus fluxos</h2>
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm text-muted">
            {failed ? (
              <button className="text-danger" onClick={load}>
                {failed}
              </button>
            ) : (
              'Carregando fluxos…'
            )}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <Workflow className="mx-auto h-10 w-10 text-muted" />
            <p className="mt-3 text-sm font-semibold text-copy">Nenhum fluxo criado ainda</p>
            <p className="mt-1 text-xs text-muted">Crie um fluxo ou escolha um modelo abaixo.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-canvas text-xs font-semibold uppercase text-muted">
                <tr>
                  <th className="px-5 py-3">Fluxo e cliente</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Gatilho</th>
                  <th className="px-4 py-3 text-right">Em curso</th>
                  <th className="px-4 py-3 text-right">Entraram</th>
                  <th className="px-4 py-3 text-right">Metas</th>
                  <th className="px-5 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => router.push(`/automations/${item.id}`)}
                    className="cursor-pointer hover:bg-canvas/80"
                  >
                    <td data-label="Fluxo e cliente" className="px-5 py-4">
                      <Link
                        className="font-semibold hover:underline"
                        href={`/automations/${item.id}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {item.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {item.client_name} • {item.node_count} blocos • v{item.version}
                      </p>
                    </td>
                    <td data-label="Status" className="px-4 py-4">
                      <Badge
                        variant={
                          item.status === 'active'
                            ? 'success'
                            : item.status === 'paused'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {item.status === 'active'
                          ? 'Ativo'
                          : item.status === 'paused'
                            ? 'Pausado'
                            : 'Rascunho'}
                      </Badge>
                    </td>
                    <td data-label="Gatilho" className="px-4 py-4 text-xs text-copy">
                      {TRIGGER_KIND_LABEL[item.trigger_kind] || item.trigger_kind}
                    </td>
                    <td
                      data-label="Em curso"
                      className="px-4 py-4 text-right font-semibold text-accent tabular-nums"
                    >
                      {item.active_runs}
                    </td>
                    <td data-label="Entraram" className="px-4 py-4 text-right text-copy tabular-nums">
                      {item.entered_count}
                    </td>
                    <td
                      data-label="Metas"
                      className="px-4 py-4 text-right font-semibold text-accent tabular-nums"
                    >
                      {item.goal_count}
                    </td>
                    <td data-label="Ações" className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canManage && (
                          <button
                            onClick={(e) => toggleStatus(item, e)}
                            title={item.status === 'active' ? 'Pausar' : 'Ativar'}
                            aria-label={(item.status === 'active' ? 'Pausar ' : 'Ativar ') + item.name}
                            className="border border-line p-1.5 text-copy hover:bg-soft"
                          >
                            {item.status === 'active' ? (
                              <Pause className="h-3.5 w-3.5 text-warning" />
                            ) : (
                              <Play className="h-3.5 w-3.5 text-accent" />
                            )}
                          </button>
                        )}
                        <button
                          onClick={(e) => handleDuplicate(item.id, e)}
                          title="Duplicar"
                          className="border border-line p-1.5 text-copy hover:bg-soft"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        {canManage && (
                          <button
                            onClick={(e) => handleDelete(item.id, e)}
                            title="Excluir"
                            aria-label={'Excluir ' + item.name}
                            className="border border-line p-1.5 text-muted hover:border-line hover:bg-negative hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Modelos de sequência</h2>
        </div>
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-4">
          {AUTOMATION_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => openCreate(preset.key)}
              className="group flex flex-col justify-between border-t border-rule py-5 text-left hover:border-accent hover:bg-soft"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={preset.key === 'outbound_classic' ? 'success' : 'primary'}>
                    {preset.badge}
                  </Badge>
                  <span className="text-[11px] font-semibold text-muted">{preset.stepsCount} blocos</span>
                </div>
                <h3 className="mt-3 text-sm font-bold text-ink group-hover:text-accent">{preset.name}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{preset.description}</p>
              </div>
              <span className="mt-4 text-xs font-semibold text-accent">Usar este modelo →</span>
            </button>
          ))}
        </div>
      </div>

      {/* Create Flow Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={
          selectedPreset
            ? AUTOMATION_PRESETS.find((p) => p.key === selectedPreset)?.name || 'Novo Fluxo'
            : 'Novo fluxo'
        }
        subtitle="Escolha o cliente e dê um nome à sequência. Você pode editar as etapas no próximo passo."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {error && <div className="bg-negative px-3 py-2 text-xs text-danger">{error}</div>}
          <div>
            <label htmlFor="cliente" className="mb-1 block text-xs font-semibold text-copy">
              Cliente *
            </label>
            <select
              id="cliente"
              required
              value={newClientId || selectedClientId || ''}
              onChange={(e) => setNewClientId(e.target.value)}
              className="w-full border border-rule px-3 py-2 text-sm"
            >
              <option value="">Escolha o cliente</option>
              {clients.filter((c) => c.status === 'active').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="nome-do-fluxo" className="mb-1 block text-xs font-semibold text-copy">
              Nome do fluxo *
            </label>
            <input
              id="nome-do-fluxo"
              required
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ex: Outbound CTOs SaaS — Q4"
              className="w-full border border-rule px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn secondary">
              Cancelar
            </button>
            <button type="submit" disabled={creating} className="btn disabled:opacity-60">
              {creating ? 'Abrindo editor...' : 'Abrir no Editor Visual'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
