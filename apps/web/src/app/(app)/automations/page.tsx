'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Copy,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Workflow,
} from 'lucide-react';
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
  const { clients, selectedClientId } = useClientScope();
  const [items, setItems] = useState<AutomationListItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<PresetKey | null>(null);
  const [newName, setNewName] = useState('');
  const [newClientId, setNewClientId] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedClientId ? `?clientId=${selectedClientId}` : '';
      const res = await fetch(`/api/automations${qs}`);
      const data = (await res.json()) as { automations: AutomationListItem[] };
      setItems(data.automations || []);
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  useEffect(() => {
    load();
  }, [load]);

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
    setNewClientId(selectedClientId || clients[0]?.id || '');
    setError('');
    setCreateOpen(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const targetClient = newClientId || selectedClientId || clients[0]?.id;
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
    } finally {
      setCreating(false);
    }
  }

  async function toggleStatus(item: AutomationListItem, e: React.MouseEvent) {
    e.stopPropagation();
    const next = item.status === 'active' ? 'paused' : 'active';
    const res = await fetch(`/api/automations/${item.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: next }),
    });
    if (!res.ok) {
      router.push(`/automations/${item.id}`);
      return;
    }
    await load();
  }

  async function handleDuplicate(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    const res = await fetch(`/api/automations/${id}/duplicate`, { method: 'POST' });
    const data = (await res.json()) as { automation?: { id: string } };
    if (data.automation?.id) {
      router.push(`/automations/${data.automation.id}`);
    }
  }

  async function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm('Excluir este fluxo de prospecção?')) return;
    await fetch(`/api/automations/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Sequências & Automações Visuais
          </h1>
          <p className="text-sm text-slate-500">
            Monte fluxos de prospecção arrastando blocos (ou comece em 1 clique com os templates B2B abaixo).
          </p>
        </div>
        <button
          onClick={() => openCreate(null)}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          Fluxo em Branco
        </button>
      </div>

      {/* 1-Click B2B Preset Cards (Overmail inspiration) */}
      <div>
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-600" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Templates Prontos de 1-Clique (já vêm conectados com copies B2B)
          </h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {AUTOMATION_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => openCreate(preset.key)}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-xs transition hover:border-indigo-500 hover:shadow-md"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={preset.key === 'outbound_classic' ? 'success' : 'purple'}>
                    {preset.badge}
                  </Badge>
                  <span className="text-[11px] font-semibold text-slate-400">
                    {preset.stepsCount} blocos
                  </span>
                </div>
                <h3 className="mt-3 text-sm font-bold text-slate-900 group-hover:text-indigo-700">
                  {preset.name}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                  {preset.description}
                </p>
              </div>
              <span className="mt-4 text-xs font-semibold text-indigo-600">
                Usar este modelo →
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Existing Automations Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-bold text-slate-900">Seus Fluxos de Prospecção</h2>
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-400">Carregando fluxos...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <Workflow className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-700">
              Nenhum fluxo criado ainda
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Clique em um dos 4 modelos prontos acima para abrir o editor visual já montado.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Fluxo & Cliente</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Gatilho</th>
                  <th className="px-4 py-3 text-right">No Fluxo</th>
                  <th className="px-4 py-3 text-right">Entraram</th>
                  <th className="px-4 py-3 text-right">Metas</th>
                  <th className="px-5 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => router.push(`/automations/${item.id}`)}
                    className="cursor-pointer hover:bg-slate-50/80"
                  >
                    <td className="px-5 py-4">
                      <p className="font-semibold text-slate-900">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        {item.client_name} • {item.node_count} blocos • v{item.version}
                      </p>
                    </td>
                    <td className="px-4 py-4">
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
                    <td className="px-4 py-4 text-xs text-slate-600">
                      {TRIGGER_KIND_LABEL[item.trigger_kind] || item.trigger_kind}
                    </td>
                    <td className="px-4 py-4 text-right font-semibold text-indigo-700 tabular-nums">
                      {item.active_runs}
                    </td>
                    <td className="px-4 py-4 text-right text-slate-700 tabular-nums">
                      {item.entered_count}
                    </td>
                    <td className="px-4 py-4 text-right font-semibold text-emerald-700 tabular-nums">
                      {item.goal_count}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={(e) => toggleStatus(item, e)}
                          title={item.status === 'active' ? 'Pausar' : 'Ativar'}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                        >
                          {item.status === 'active' ? (
                            <Pause className="h-3.5 w-3.5 text-amber-600" />
                          ) : (
                            <Play className="h-3.5 w-3.5 text-emerald-600" />
                          )}
                        </button>
                        <button
                          onClick={(e) => handleDuplicate(item.id, e)}
                          title="Duplicar"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={(e) => handleDelete(item.id, e)}
                          title="Excluir"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Flow Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={
          selectedPreset
            ? AUTOMATION_PRESETS.find((p) => p.key === selectedPreset)?.name || 'Novo Fluxo'
            : 'Novo Fluxo de Prospecção'
        }
        subtitle="Você poderá arrastar, editar copies com IA e ajustar todas as ramificações no editor visual."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Cliente *</label>
            <select
              required
              value={newClientId || selectedClientId || clients[0]?.id || ''}
              onChange={(e) => setNewClientId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Nome do Fluxo *</label>
            <input
              required
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ex: Outbound CTOs SaaS — Q4"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {creating ? 'Abrindo editor...' : 'Abrir no Editor Visual'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
