'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  Pause,
  Play,
  Save,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  validateAutomationDefinition,
  type AutomationDefinition,
  type AutomationIssue,
  type AutomationNode,
  type AutomationNodeType,
} from '@overb2b/core/automations';
import {
  NODE_TYPE_LABEL,
  PALETTE_TYPES,
  createDefaultNode,
  freeHandleForNode,
  issueLabelPT,
  placeAfterNode,
  sameDefinition,
  statsByNode,
} from './graph-helpers';
import { CanvasContext, NODE_TYPES, NodeTile, type FlowNode } from './nodes';
import {
  FlowSettingsPanel,
  NodeInspector,
  type FlowGlobalSettings,
  type MailboxSelectItem,
} from './inspector';
import { RunsTab } from './runs-tab';
import { Badge } from '@/components/ui';

const DND_TYPE = 'application/x-overb2b-node';

function toFlow(def: AutomationDefinition): { nodes: FlowNode[]; edges: Edge[] } {
  return {
    nodes: def.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: node.position,
      data: { node },
      deletable: node.type !== 'trigger',
    })),
    edges: def.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      sourceHandle: e.handle,
      targetHandle: 'in',
    })),
  };
}

function fromFlow(nodes: readonly FlowNode[], edges: readonly Edge[]): AutomationDefinition {
  return {
    version: 1,
    nodes: nodes.map((n) => ({ ...n.data.node, position: n.position })),
    edges: edges.map((e) => ({
      id: e.id,
      from: e.source,
      to: e.target,
      handle: e.sourceHandle ?? 'next',
    })),
  };
}

function CanvasStage({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onDropNode,
  onSelectionChange,
}: {
  nodes: FlowNode[];
  edges: Edge[];
  onNodesChange: ReturnType<typeof useNodesState<FlowNode>>[2];
  onEdgesChange: ReturnType<typeof useEdgesState<Edge>>[2];
  onConnect: (c: Connection) => void;
  onDropNode: (type: Exclude<AutomationNodeType, 'trigger'>, pos: { x: number; y: number }) => void;
  onSelectionChange: (p: OnSelectionChangeParams<FlowNode, Edge>) => void;
}) {
  const { screenToFlowPosition } = useReactFlow<FlowNode, Edge>();

  return (
    <div
      className="ob-auto-canvas"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DND_TYPE)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }
      }}
      onDrop={(e) => {
        const type = e.dataTransfer.getData(DND_TYPE) as Exclude<AutomationNodeType, 'trigger'> | '';
        if (!type) return;
        e.preventDefault();
        onDropNode(type, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}
    >
      <ReactFlow<FlowNode, Edge>
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onSelectionChange={onSelectionChange}
        isValidConnection={(c) => c.source !== c.target}
        fitView
        fitViewOptions={{ padding: 0.22, maxZoom: 0.95 }}
        minZoom={0.35}
        maxZoom={1.5}
        defaultEdgeOptions={{
          type: 'smoothstep',
          markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15 },
        }}
        deleteKeyCode={['Backspace', 'Delete']}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#cbd5e1" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  );
}

interface AutomationPayload {
  automation: {
    id: string;
    client_id: string;
    client_name: string;
    name: string;
    description: string;
    status: 'draft' | 'active' | 'paused' | 'archived';
    version: number;
    definition: AutomationDefinition;
    mx_routing_enabled: boolean;
    plain_text_only: boolean;
    stop_on_reply: boolean;
    stop_on_domain_reply: boolean;
    min_delay_minutes: number;
    max_delay_minutes: number;
    send_window_start: string;
    send_window_end: string;
    entered_count: number;
    completed_count: number;
    goal_count: number;
  };
  mailboxIds: string[];
  nodeStats: Array<{ nodeId: string; status: string; handle: string | null; count: number }>;
  runStats: { active: number; waiting: number; completed: number; exited: number };
}

function EditorInner({ id }: { id: string }) {
  const router = useRouter();
  const { fitView } = useReactFlow<FlowNode, Edge>();

  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<AutomationPayload | null>(null);
  const [mailboxes, setMailboxes] = useState<MailboxSelectItem[]>([]);

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [settings, setSettings] = useState<FlowGlobalSettings>({
    name: '',
    description: '',
    mxRoutingEnabled: true,
    plainTextOnly: true,
    stopOnReply: true,
    stopOnDomainReply: true,
    minDelayMinutes: 4,
    maxDelayMinutes: 13,
    sendWindowStart: '08:30',
    sendWindowEnd: '18:00',
    mailboxIds: [],
  });
  const [savedSnapshot, setSavedSnapshot] = useState<{
    def: AutomationDefinition;
    settings: FlowGlobalSettings;
  } | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [tab, setTab] = useState<'flow' | 'runs'>('flow');
  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [autoRes, mbRes] = await Promise.all([
        fetch(`/api/automations/${id}`),
        fetch('/api/mailboxes'),
      ]);
      if (!autoRes.ok) {
        setToast({ type: 'err', text: 'Fluxo não encontrado.' });
        return;
      }
      const data = (await autoRes.json()) as AutomationPayload;
      const mbJson = (await mbRes.json()) as { mailboxes: MailboxSelectItem[] };
      setPayload(data);
      setMailboxes(mbJson.mailboxes || []);

      const flow = toFlow(data.automation.definition);
      setNodes(flow.nodes);
      setEdges(flow.edges);

      const initialSettings: FlowGlobalSettings = {
        name: data.automation.name,
        description: data.automation.description || '',
        mxRoutingEnabled: data.automation.mx_routing_enabled,
        plainTextOnly: data.automation.plain_text_only,
        stopOnReply: data.automation.stop_on_reply,
        stopOnDomainReply: data.automation.stop_on_domain_reply,
        minDelayMinutes: data.automation.min_delay_minutes,
        maxDelayMinutes: data.automation.max_delay_minutes,
        sendWindowStart: data.automation.send_window_start,
        sendWindowEnd: data.automation.send_window_end,
        mailboxIds: data.mailboxIds || [],
      };
      setSettings(initialSettings);
      setSavedSnapshot({ def: data.automation.definition, settings: initialSettings });
    } finally {
      setLoading(false);
    }
  }, [id, setNodes, setEdges]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const def = useMemo(() => fromFlow(nodes, edges), [nodes, edges]);
  const issues = useMemo<AutomationIssue[]>(() => validateAutomationDefinition(def), [def]);
  const issueNodeIds = useMemo(
    () => new Set(issues.flatMap((i) => (i.nodeId ? [i.nodeId] : []))),
    [issues],
  );
  const stats = useMemo(() => statsByNode(payload?.nodeStats || []), [payload?.nodeStats]);
  const canvasCtx = useMemo(() => ({ stats, issues: issueNodeIds }), [stats, issueNodeIds]);

  const dirty = useMemo(() => {
    if (!savedSnapshot) return false;
    return (
      !sameDefinition(def, savedSnapshot.def) ||
      JSON.stringify(settings) !== JSON.stringify(savedSnapshot.settings)
    );
  }, [def, settings, savedSnapshot]);

  const nodeName = useCallback(
    (nodeId: string) => {
      const found = def.nodes.find((n) => n.id === nodeId);
      return found ? found.name || NODE_TYPE_LABEL[found.type] : nodeId;
    },
    [def.nodes],
  );

  const selectedNode = selectedNodeId
    ? nodes.find((n) => n.id === selectedNodeId)?.data.node
    : undefined;

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      const handle = c.sourceHandle ?? 'next';
      setEdges((es) => [
        ...es.filter((e) => !(e.source === c.source && (e.sourceHandle ?? 'next') === handle)),
        {
          id: `${c.source}:${handle}`,
          source: c.source,
          target: c.target,
          sourceHandle: handle,
          targetHandle: 'in',
        },
      ]);
    },
    [setEdges],
  );

  // Overmail magic: clicking a palette block places it under the selected node AND auto-connects the next free handle!
  const addNode = useCallback(
    (type: Exclude<AutomationNodeType, 'trigger'>, dropPos?: { x: number; y: number }) => {
      const current = fromFlow(nodes, edges);
      const anchor = selectedNodeId
        ? current.nodes.find((n) => n.id === selectedNodeId)
        : current.nodes[current.nodes.length - 1];
      const position = dropPos ?? placeAfterNode(current.nodes, anchor);
      const newNode = createDefaultNode(type, position);

      setNodes((ns) => [
        ...ns.map((n) => ({ ...n, selected: false })),
        {
          id: newNode.id,
          type: newNode.type,
          position: newNode.position,
          data: { node: newNode },
          deletable: true,
          selected: true,
        },
      ]);

      if (anchor && !dropPos) {
        const free = freeHandleForNode(anchor, current.edges);
        if (free) {
          onConnect({ source: anchor.id, sourceHandle: free, target: newNode.id, targetHandle: 'in' });
        }
      }
      setSelectedNodeId(newNode.id);
    },
    [nodes, edges, selectedNodeId, setNodes, onConnect],
  );

  const updateNode = useCallback(
    (next: AutomationNode) => {
      setNodes((ns) =>
        ns.map((n) =>
          n.id === next.id ? { ...n, data: { node: { ...next, position: n.position } } } : n,
        ),
      );
    },
    [setNodes],
  );

  const removeNode = useCallback(
    (nodeId: string) => {
      setNodes((ns) => ns.filter((n) => n.id !== nodeId));
      setEdges((es) => es.filter((e) => e.source !== nodeId && e.target !== nodeId));
      setSelectedNodeId(null);
    },
    [setNodes, setEdges],
  );

  const removeSelectedEdges = useCallback(() => {
    setEdges((es) => es.filter((e) => !selectedEdgeIds.includes(e.id)));
    setSelectedEdgeIds([]);
  }, [selectedEdgeIds, setEdges]);

  const focusNode = useCallback(
    (nodeId: string) => {
      setTab('flow');
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === nodeId })));
      setSelectedNodeId(nodeId);
      requestAnimationFrame(() => {
        fitView({ nodes: [{ id: nodeId }], duration: 240, maxZoom: 1 });
      });
    },
    [setNodes, fitView],
  );

  const onSelectionChange = useCallback((params: OnSelectionChangeParams<FlowNode, Edge>) => {
    setSelectedNodeId(params.nodes[0]?.id ?? null);
    setSelectedEdgeIds(params.edges.map((e) => e.id));
  }, []);

  const handleSave = useCallback(async () => {
    if (saving || !dirty) return;
    setSaving(true);
    setToast(null);
    try {
      const res = await fetch(`/api/automations/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...settings,
          definition: def,
        }),
      });
      const data = (await res.json()) as { error?: string; automation?: { version: number } };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Erro ao salvar fluxo.' });
        return;
      }
      setSavedSnapshot({ def, settings });
      if (data.automation && payload) {
        setPayload({
          ...payload,
          automation: { ...payload.automation, version: data.automation.version, name: settings.name },
        });
      }
      setToast({ type: 'ok', text: 'Fluxo salvo com sucesso!' });
    } finally {
      setSaving(false);
    }
  }, [saving, dirty, id, settings, def, payload]);

  // Ctrl+S / Cmd+S shortcut just like Overmail
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave]);

  async function toggleStatus() {
    if (!payload) return;
    const next = payload.automation.status === 'active' ? 'paused' : 'active';
    if (next === 'active' && dirty) {
      await handleSave();
    }
    setStatusBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/automations/${id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Não foi possível alterar o status.' });
        return;
      }
      setPayload({
        ...payload,
        automation: { ...payload.automation, status: next },
      });
      setToast({
        type: 'ok',
        text: next === 'active' ? 'Fluxo ativado! O Worker já está monitorando.' : 'Fluxo pausado.',
      });
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleEnrollLeads() {
    setEnrolling(true);
    setToast(null);
    try {
      const res = await fetch(`/api/automations/${id}/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 200 }),
      });
      const data = (await res.json()) as { enrolled?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Falha ao inscrever leads.' });
        return;
      }
      setToast({
        type: 'ok',
        text: `${data.enrolled || 0} lead(s) válidos inscritos na entrada deste fluxo!`,
      });
      await loadData();
    } finally {
      setEnrolling(false);
    }
  }

  async function handleDuplicate() {
    const res = await fetch(`/api/automations/${id}/duplicate`, { method: 'POST' });
    const data = (await res.json()) as { automation?: { id: string } };
    if (data.automation?.id) {
      router.push(`/automations/${data.automation.id}`);
    }
  }

  if (loading || !payload) {
    return <div className="h-[640px] animate-pulse rounded-2xl bg-slate-200" />;
  }

  const auto = payload.automation;
  const inFlow = (payload.runStats.active || 0) + (payload.runStats.waiting || 0);

  return (
    <div className="space-y-4">
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/automations"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-bold tracking-tight text-slate-900">
                {settings.name || 'Fluxo sem nome'}
              </h1>
              <Badge
                variant={
                  auto.status === 'active'
                    ? 'success'
                    : auto.status === 'paused'
                      ? 'warning'
                      : 'neutral'
                }
              >
                {auto.status === 'active'
                  ? 'Ativo'
                  : auto.status === 'paused'
                    ? 'Pausado'
                    : 'Rascunho'}
              </Badge>
              {dirty && <Badge variant="warning">Não salvo</Badge>}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {auto.client_name} • {inFlow} no fluxo • {auto.entered_count} entraram •{' '}
              {auto.goal_count} metas • v{auto.version}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={enrolling}
            onClick={handleEnrollLeads}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <UserPlus className="h-3.5 w-3.5" />
            {enrolling ? 'Inscrevendo...' : 'Inscrever Leads'}
          </button>
          <button
            type="button"
            onClick={handleDuplicate}
            title="Duplicar fluxo"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={statusBusy || (auto.status !== 'active' && issues.length > 0)}
            onClick={toggleStatus}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
              auto.status === 'active'
                ? 'bg-amber-500 hover:bg-amber-600'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {auto.status === 'active' ? (
              <>
                <Pause className="h-3.5 w-3.5" /> Pausar
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> Ativar Fluxo
              </>
            )}
          </button>
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Salvando...' : 'Salvar (Ctrl+S)'}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setTab('flow')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'flow'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Fluxo Visual
          </button>
          <button
            type="button"
            onClick={() => setTab('runs')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'runs'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Leads no Fluxo ({inFlow})
          </button>
        </div>
        <span className="hidden text-[11px] text-slate-400 sm:inline">
          Dica: clique em um bloco na esquerda para encadear automaticamente abaixo do bloco selecionado.
        </span>
      </div>

      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Live Structural Issues Strip (Overmail style — click focuses node!) */}
      {issues.length > 0 && (
        <div className="rounded-xl border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50/70 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            {issues.length} pendência(s) antes de ativar — clique para focar no bloco:
          </div>
          <ul className="mt-1.5 space-y-1 text-xs text-amber-900">
            {issues.map((issue, idx) => (
              <li key={idx} className="flex items-center gap-1.5">
                <span className="text-amber-500">•</span>
                {issue.nodeId ? (
                  <button
                    type="button"
                    onClick={() => focusNode(issue.nodeId!)}
                    className="underline decoration-dotted underline-offset-2 hover:text-indigo-700"
                  >
                    {issueLabelPT(issue, nodeName)}
                  </button>
                ) : (
                  <span>{issueLabelPT(issue, nodeName)}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'runs' ? (
        <RunsTab automationId={id} nodeName={nodeName} />
      ) : (
        <CanvasContext.Provider value={canvasCtx}>
          <div className="ob-auto-editor">
            {/* Left Palette */}
            <aside className="ob-auto-palette">
              <p className="mb-2.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                Blocos de Prospecção
              </p>
              <div className="space-y-1.5">
                {PALETTE_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DND_TYPE, type);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onClick={() => addNode(type)}
                    className="ob-auto-block"
                  >
                    <NodeTile type={type} size="sm" />
                    <span className="truncate">{NODE_TYPE_LABEL[type]}</span>
                  </button>
                ))}
              </div>
              <div className="mt-5 rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-500">
                <p className="flex items-center gap-1 font-semibold text-slate-700">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-600" /> Montagem rápida
                </p>
                <p className="mt-1">
                  Arraste blocos para o canvas ou apenas <strong>clique</strong> para adicionar já
                  conectado ao bloco selecionado. Pressione <code>Del</code> para remover conexões.
                </p>
              </div>
            </aside>

            {/* Center React Flow Canvas */}
            <CanvasStage
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onDropNode={(type, pos) => addNode(type, pos)}
              onSelectionChange={onSelectionChange}
            />

            {/* Right Contextual Inspector */}
            <aside className="ob-auto-inspector">
              {selectedNode ? (
                <NodeInspector
                  node={selectedNode}
                  onChange={updateNode}
                  onDelete={() => removeNode(selectedNode.id)}
                />
              ) : selectedEdgeIds.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-sm font-bold text-slate-900">
                    {selectedEdgeIds.length} conexão(ões) selecionada(s)
                  </p>
                  <p className="text-xs text-slate-500">
                    Você pode remover esta seta ou arrastar uma nova conexão a partir de qualquer bolinha inferior dos blocos.
                  </p>
                  <button
                    type="button"
                    onClick={removeSelectedEdges}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remover conexão
                  </button>
                </div>
              ) : (
                <FlowSettingsPanel
                  settings={settings}
                  mailboxes={mailboxes}
                  onChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
                />
              )}
            </aside>
          </div>
        </CanvasContext.Provider>
      )}
    </div>
  );
}

export function FlowEditor({ id }: { id: string }) {
  return (
    <ReactFlowProvider>
      <EditorInner id={id} />
    </ReactFlowProvider>
  );
}
