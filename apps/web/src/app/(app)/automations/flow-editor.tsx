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
import { useClientScope } from '@/components/ClientContext';
import { Badge } from '@/components/ui';
import { send } from '@/lib/data';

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
        fitViewOptions={{
          // Start at the trigger. The fit control still frames the entire flow.
          nodes: nodes.filter((n) => n.type === 'trigger').slice(0, 1),
          padding: { x: '14px', top: '20px', bottom: '76%' },
          maxZoom: 1,
        }}
        minZoom={0.2}
        maxZoom={1.5}
        defaultEdgeOptions={{
          type: 'smoothstep',
          markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15 },
        }}
        deleteKeyCode={['Backspace', 'Delete']}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#c8c8c8" />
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
  const [failed, setFailed] = useState('');
  const { canManage } = useClientScope();

  const loadData = useCallback(async () => {
    setLoading(true);
    setFailed('');
    try {
      const [data, boxes] = await Promise.all([
        send<AutomationPayload>(`/api/automations/${id}`, 'GET'),
        send<{ mailboxes: Array<MailboxSelectItem & { client_id: string | null }> }>(
          '/api/mailboxes',
          'GET',
        ),
      ]);
      // A mailbox of another client can never send in this flow.
      const usable = boxes.mailboxes.filter(
        (m) => !m.client_id || m.client_id === data.automation.client_id,
      );
      setPayload(data);
      setMailboxes(usable);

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
        mailboxIds: (data.mailboxIds || []).filter((box) => usable.some((m) => m.id === box)),
      };
      setSettings(initialSettings);
      setSavedSnapshot({ def: fromFlow(flow.nodes, flow.edges), settings: initialSettings });
    } catch (e) {
      setFailed((e as Error).message);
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

  const selectedNode = selectedNodeId ? nodes.find((n) => n.id === selectedNodeId)?.data.node : undefined;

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
      // A fixed wait has a single way out. A link from the removed one would lead nowhere.
      if (next.type === 'wait' && next.data.mode === 'duration')
        setEdges((es) => es.filter((e) => e.source !== next.id || e.sourceHandle !== 'timeout'));
      setNodes((ns) =>
        ns.map((n) =>
          n.id === next.id ? { ...n, data: { node: { ...next, position: n.position } } } : n,
        ),
      );
    },
    [setNodes, setEdges],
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
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        automation?: { version: number };
      };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Erro ao salvar fluxo.' });
        return;
      }
      setSavedSnapshot({ def, settings });
      const version = data.automation?.version;
      if (version)
        setPayload(
          (p) => p && { ...p, automation: { ...p.automation, version, name: settings.name } },
        );
      setToast({ type: 'ok', text: 'Fluxo salvo.' });
      return true;
    } catch {
      setToast({ type: 'err', text: 'Falha ao salvar o fluxo. Confira a conexão.' });
      return false;
    } finally {
      setSaving(false);
    }
  }, [saving, dirty, id, settings, def]);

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

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    // Links inside the app do not unload the page.
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.('a[href]');
      if (
        a &&
        !a.getAttribute('href')!.startsWith('#') &&
        a.getAttribute('target') !== '_blank' &&
        !confirm('Sair sem salvar as mudanças deste fluxo?')
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', click, true);
    };
  }, [dirty]);

  async function toggleStatus() {
    if (!payload) return;
    const next = payload.automation.status === 'active' ? 'paused' : 'active';
    if (next === 'active' && dirty) {
      if (!(await handleSave())) return;
    }
    if (
      next === 'active' &&
      !confirm(
        'Ativar ' +
          settings.name +
          ' para ' +
          payload.automation.client_name +
          '? Os contatos inscritos poderão receber mensagens.',
      )
    )
      return;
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
      // The save before the activation already changed the name and the version.
      setPayload((p) => p && { ...p, automation: { ...p.automation, status: next } });
      setToast({
        type: 'ok',
        text: next === 'active' ? 'Fluxo ativado.' : 'Fluxo pausado.',
      });
    } catch {
      setToast({ type: 'err', text: 'Falha de conexão. Tente novamente.' });
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleEnrollLeads() {
    if (
      !payload ||
      !confirm(
        'Inscrever até 200 contatos elegíveis de ' +
          payload.automation.client_name +
          ' no fluxo ' +
          payload.automation.name +
          '? Se estiver ativo, o envio poderá começar.',
      )
    )
      return;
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
      // Only the numbers change. The drawing may have edits made in the meantime.
      const fresh = await send<AutomationPayload>(`/api/automations/${id}`, 'GET').catch(() => null);
      if (fresh)
        setPayload(
          (p) =>
            p && {
              ...p,
              nodeStats: fresh.nodeStats,
              runStats: fresh.runStats,
              automation: { ...p.automation, entered_count: fresh.automation.entered_count },
            },
        );
    } catch {
      setToast({ type: 'err', text: 'Falha de conexão. Confira os contatos do fluxo antes de repetir.' });
    } finally {
      setEnrolling(false);
    }
  }

  async function handleDuplicate() {
    try {
      const copy = await send<{ automation: { id: string } }>(`/api/automations/${id}/duplicate`, 'POST');
      router.push(`/automations/${copy.automation.id}`);
    } catch (e) {
      setToast({ type: 'err', text: (e as Error).message });
    }
  }

  if (failed && !payload)
    return (
      <div role="alert" className="space-y-3 text-sm">
        <p className="text-danger">{failed}</p>
        <button className="btn secondary" onClick={loadData}>
          Tentar de novo
        </button>
      </div>
    );
  if (loading || !payload) {
    return <div className="h-[640px] animate-pulse bg-line" />;
  }

  const auto = payload.automation;
  const inFlow = (payload.runStats.active || 0) + (payload.runStats.waiting || 0);

  return (
    <div className="studio space-y-4">
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/automations"
            aria-label="Voltar aos fluxos"
            className="border border-line bg-white p-2 text-copy hover:bg-canvas"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-bold tracking-tight text-ink">
                {settings.name || 'Fluxo sem nome'}
              </h1>
              <Badge
                variant={
                  auto.status === 'active' ? 'success' : auto.status === 'paused' ? 'warning' : 'neutral'
                }
              >
                {auto.status === 'active' ? 'Ativo' : auto.status === 'paused' ? 'Pausado' : 'Rascunho'}
              </Badge>
              {dirty && <Badge variant="warning">Não salvo</Badge>}
            </div>
            <p className="mt-0.5 text-xs text-muted">
              {auto.client_name} • {inFlow} no fluxo • {auto.entered_count} entraram • {auto.goal_count}{' '}
              metas • v{auto.version}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            hidden={!canManage}
            disabled={enrolling || dirty || saving}
            onClick={handleEnrollLeads}
            className="inline-flex items-center gap-1.5 border border-line bg-white px-3 py-2 text-xs font-semibold text-copy hover:bg-canvas disabled:opacity-60 [&[hidden]]:hidden"
          >
            <UserPlus className="h-3.5 w-3.5" />
            {enrolling ? 'Inscrevendo...' : 'Inscrever leads'}
          </button>
          <button
            type="button"
            onClick={handleDuplicate}
            disabled={dirty}
            aria-label="Duplicar fluxo"
            title={dirty ? 'Salve antes de duplicar' : 'Duplicar fluxo'}
            className="inline-flex items-center gap-1.5 border border-line bg-white px-3 py-2 text-xs font-semibold text-copy hover:bg-canvas"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            hidden={!canManage}
            disabled={statusBusy || (auto.status !== 'active' && issues.length > 0)}
            onClick={toggleStatus}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60 [&[hidden]]:hidden ${
              auto.status === 'active' ? 'bg-warning hover:bg-warning' : 'bg-accent hover:bg-accent'
            }`}
          >
            {auto.status === 'active' ? (
              <>
                <Pause className="h-3.5 w-3.5" /> Pausar
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> Ativar fluxo
              </>
            )}
          </button>
          <button
            type="button"
            hidden={!canManage && auto.status !== 'draft'}
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
            className="btn disabled:opacity-60 [&[hidden]]:hidden"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Salvando...' : 'Salvar (Ctrl+S)'}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center justify-between border-b border-line">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setTab('flow')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'flow'
                ? 'border-accent text-accent'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Fluxo visual
          </button>
          <button
            type="button"
            onClick={() => setTab('runs')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'runs'
                ? 'border-accent text-accent'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Leads no fluxo ({inFlow})
          </button>
        </div>
        <span className="hidden text-xs text-muted xl:inline">
          Dica: clique em um bloco na esquerda para encadear automaticamente abaixo do bloco selecionado.
        </span>
      </div>

      {toast && (
        <div
          className={`border px-4 py-2.5 text-xs font-medium ${
            toast.type === 'ok'
              ? 'border-line bg-positive text-accent'
              : 'border-line bg-negative text-danger'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Live Structural Issues Strip (Overmail style — click focuses node!) */}
      {issues.length > 0 && (
        <div className="border border-line border-l-4 border-l-warning bg-caution/70 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-bold text-warning">
            <AlertTriangle className="h-4 w-4 text-warning" />
            {issues.length} pendência(s) antes de ativar — clique para focar no bloco:
          </div>
          <ul className="mt-1.5 space-y-1 text-xs text-warning">
            {issues.map((issue, idx) => (
              <li key={idx} className="flex items-center gap-1.5">
                <span className="text-warning">•</span>
                {issue.nodeId ? (
                  <button
                    type="button"
                    onClick={() => focusNode(issue.nodeId!)}
                    className="underline decoration-dotted underline-offset-2 hover:text-accent"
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
              <p className="mb-2.5 text-[10.5px] font-bold uppercase tracking-wider text-muted">
                Blocos de prospecção
              </p>
              <div className="block-list">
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
              <div className="mt-5 bg-canvas p-3 text-[11px] leading-relaxed text-muted">
                <p className="flex items-center gap-1 font-semibold text-copy">
                  <Sparkles className="h-3.5 w-3.5 text-accent" /> Montagem rápida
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
                  clientId={auto.client_id}
                  node={selectedNode}
                  onChange={updateNode}
                  onDelete={() => removeNode(selectedNode.id)}
                />
              ) : selectedEdgeIds.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-sm font-bold text-ink">
                    {selectedEdgeIds.length} conexão(ões) selecionada(s)
                  </p>
                  <p className="text-xs text-muted">
                    Você pode remover esta seta ou arrastar uma nova conexão a partir de qualquer bolinha
                    inferior dos blocos.
                  </p>
                  <button
                    type="button"
                    onClick={removeSelectedEdges}
                    className="inline-flex items-center gap-1.5 bg-danger px-3.5 py-2 text-xs font-semibold text-white hover:bg-action"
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
