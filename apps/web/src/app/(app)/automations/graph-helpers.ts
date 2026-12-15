import {
  AUTOMATION_NODE_HANDLES,
  requiredHandlesForNode,
  type AutomationDefinition,
  type AutomationIssue,
  type AutomationNode,
  type AutomationNodeType,
} from '@overb2b/core/automations';

export const PALETTE_TYPES: readonly Exclude<AutomationNodeType, 'trigger'>[] = [
  'send_email',
  'wait',
  'condition',
  'split',
  'update_lead',
  'webhook',
  'exit',
];

export const ROW_GAP = 165;
export const COL_GAP = 330;

export function newNodeId(type: AutomationNodeType): string {
  return `${type}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultNode(
  type: Exclude<AutomationNodeType, 'trigger'>,
  position: { x: number; y: number },
): AutomationNode {
  const base = { id: newNodeId(type), position };
  switch (type) {
    case 'send_email':
      return {
        ...base,
        type,
        name: 'Enviar Cold Email',
        data: {
          subject: '{Dúvida rápida|Pergunta rápida} sobre {{company|sua empresa}}',
          bodyText:
            '{Olá|Oi} {{first_name|tudo bem}},\n\nEscreva aqui sua abordagem direta em texto puro...',
          isReplyInThread: false,
          plainTextOnly: true,
          preferredMxGroup: 'auto',
        },
      };
    case 'wait':
      return {
        ...base,
        type,
        name: 'Aguardar Resposta',
        data: {
          mode: 'until_reply',
          timeout: { amount: 3, unit: 'days' },
        },
      };
    case 'condition':
      return {
        ...base,
        type,
        name: 'Lead Respondeu?',
        data: {
          condition: { kind: 'replied' },
        },
      };
    case 'split':
      return {
        ...base,
        type,
        name: 'Dividir tráfego',
        data: {
          percentA: 50,
          labelA: 'Oferta A',
          labelB: 'Oferta B',
        },
      };
    case 'update_lead':
      return {
        ...base,
        type,
        name: 'Atualizar Tag',
        data: {
          action: 'add_tag',
          key: 'tag',
          value: 'engajado',
        },
      };
    case 'webhook':
      return {
        ...base,
        type,
        name: 'Webhook CRM / WhatsApp',
        data: {
          url: '',
          eventLabel: 'overb2b.hot_lead',
        },
      };
    case 'exit':
      return {
        ...base,
        type,
        name: 'Fim do Fluxo',
        data: { outcome: 'end' },
      };
  }
}

export function placeAfterNode(
  nodes: readonly AutomationNode[],
  anchor?: AutomationNode,
): { x: number; y: number } {
  if (anchor) {
    return { x: anchor.position.x, y: anchor.position.y + ROW_GAP };
  }
  const lowest = nodes.reduce((max, n) => Math.max(max, n.position.y), -ROW_GAP);
  return { x: 0, y: lowest + ROW_GAP };
}

export function normalizeDefinition(def: AutomationDefinition): AutomationDefinition {
  return {
    ...def,
    nodes: def.nodes.map((n) => ({
      ...n,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    })),
  };
}

export function sameDefinition(a: AutomationDefinition, b: AutomationDefinition): boolean {
  return JSON.stringify(normalizeDefinition(a)) === JSON.stringify(normalizeDefinition(b));
}

export interface NodeStat {
  entered: number;
  byHandle: Record<string, number>;
  failed: number;
}

export function statsByNode(
  rows: readonly { nodeId: string; status: string; handle: string | null; count: number }[],
): Map<string, NodeStat> {
  const map = new Map<string, NodeStat>();
  for (const r of rows) {
    const cur = map.get(r.nodeId) ?? { entered: 0, byHandle: {}, failed: 0 };
    cur.entered += r.count;
    if (r.status === 'failed') cur.failed += r.count;
    if (r.handle) cur.byHandle[r.handle] = (cur.byHandle[r.handle] ?? 0) + r.count;
    map.set(r.nodeId, cur);
  }
  return map;
}

export const NODE_TYPE_LABEL: Record<AutomationNodeType, string> = {
  trigger: 'Gatilho',
  send_email: 'Cold Email',
  wait: 'Aguardar',
  condition: 'Condição Se/Senão',
  split: 'Dividir tráfego',
  update_lead: 'Atualizar Lead',
  webhook: 'Webhook / CRM',
  exit: 'Fim / Meta',
};

export const TRIGGER_KIND_LABEL: Record<string, string> = {
  lead_imported: 'Lead válido importado',
  manual_batch: 'Inscrição manual / lote',
  mx_segment: 'Segmento MX / Cargo',
  schedule: 'Agendamento diário',
};

export function durationLabelPT(amount: number, unit: string): string {
  const singular: Record<string, string> = {
    minutes: 'minuto',
    hours: 'hora',
    days: 'dia',
    weeks: 'semana',
  };
  const plural: Record<string, string> = {
    minutes: 'minutos',
    hours: 'horas',
    days: 'dias',
    weeks: 'semanas',
  };
  return `${amount} ${amount === 1 ? singular[unit] || unit : plural[unit] || unit}`;
}

export function nodeSummaryPT(node: AutomationNode): string {
  switch (node.type) {
    case 'trigger': {
      const t = node.data.trigger;
      const base = TRIGGER_KIND_LABEL[t.kind] || t.kind;
      if ('mxFilter' in t && t.mxFilter !== 'all') {
        return `${base} • MX: ${t.mxFilter.toUpperCase()}`;
      }
      return base;
    }
    case 'send_email': {
      const subj = node.data.subject.trim() || 'Sem assunto definido';
      const prefix = node.data.isReplyInThread ? 'Re: ' : '';
      return `${prefix}${subj}`;
    }
    case 'wait':
      return node.data.mode === 'until_reply'
        ? `Espera resposta por até ${durationLabelPT(node.data.timeout.amount, node.data.timeout.unit)}`
        : `Pausa por ${durationLabelPT(node.data.duration.amount, node.data.duration.unit)}`;
    case 'condition': {
      const c = node.data.condition;
      if (c.kind === 'replied') return 'O lead respondeu algum e-mail?';
      if (c.kind === 'ai_category') return `Triagem IA = ${c.category}`;
      if (c.kind === 'mx_provider') return `Provedor MX = ${c.provider.toUpperCase()}`;
      return `${c.field} ${c.op} "${c.value}"`;
    }
    case 'split':
      return `${node.data.percentA}% ${node.data.labelA} / ${100 - node.data.percentA}% ${node.data.labelB}`;
    case 'update_lead':
      if (node.data.action === 'add_suppression') return 'Mover para lista de supressão (Opt-out)';
      return `${node.data.key || 'tag'} = ${node.data.value || '—'}`;
    case 'webhook':
      return node.data.url.trim() || 'URL do webhook pendente';
    case 'exit':
      return node.data.outcome === 'goal' ? 'Contabilizar como Meta Alcançada' : 'Encerrar cadência';
  }
}

export function handleLabelPT(handle: string, node: AutomationNode): string {
  if (node.type === 'wait' && node.data.mode === 'until_reply') {
    if (handle === 'next') return 'Respondeu';
    if (handle === 'timeout') return 'Sem resposta';
  }
  if (node.type === 'split') {
    if (handle === 'a') return `${node.data.labelA || 'A'} (${node.data.percentA}%)`;
    if (handle === 'b') return `${node.data.labelB || 'B'} (${100 - node.data.percentA}%)`;
  }
  if (handle === 'yes') return 'Sim';
  if (handle === 'no') return 'Não';
  if (handle === 'timeout') return 'Timeout';
  return 'Próximo';
}

export function visibleHandlesForNode(node: AutomationNode): readonly string[] {
  if (node.type === 'wait') {
    return node.data.mode === 'until_reply' ? ['next', 'timeout'] : ['next'];
  }
  return AUTOMATION_NODE_HANDLES[node.type];
}

export function issueLabelPT(issue: AutomationIssue, nodeName: (id: string) => string): string {
  const target = issue.nodeId ? `"${nodeName(issue.nodeId)}"` : 'fluxo';
  switch (issue.code) {
    case 'no_trigger':
      return 'O fluxo precisa de um nó de Gatilho.';
    case 'many_triggers':
      return `Há mais de um gatilho (${target}).`;
    case 'unreachable':
      return `O bloco ${target} está desconectado do gatilho.`;
    case 'dangling':
      return `O bloco ${target} tem uma saída sem conexão para o próximo passo.`;
    case 'loop_without_wait':
      return `Loop infinito detectado em ${target}: adicione um bloco "Aguardar" no ciclo.`;
    case 'self_loop':
      return `O bloco ${target} está ligado a si mesmo.`;
    case 'email_subject':
      return `Falta preencher o Assunto no bloco ${target}.`;
    case 'email_body':
      return `Falta preencher o Corpo do e-mail no bloco ${target}.`;
    case 'webhook_url':
      return `Informe uma URL válida (https://...) no webhook ${target}.`;
    default:
      return `Pendência estrutural (${issue.code}) em ${target}.`;
  }
}

export function freeHandleForNode(
  node: AutomationNode,
  existingEdges: readonly { from: string; handle: string }[],
): string | undefined {
  const handles = requiredHandlesForNode(node);
  return handles.find((h) => !existingEdges.some((e) => e.from === node.id && e.handle === h));
}
