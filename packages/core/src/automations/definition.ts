import { z } from 'zod';

/**
 * OverB2B Visual Prospecting Flow Contract (inspired by Overmail's automation studio).
 * Shared between the React Flow editor, REST API, and BullMQ Worker execution engine.
 */

export const AUTOMATION_MAX_NODES = 120;
export const AUTOMATION_NODE_ID = z.string().min(1).max(64);

const positionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const WAIT_UNITS = ['minutes', 'hours', 'days', 'weeks'] as const;
export type WaitUnit = (typeof WAIT_UNITS)[number];

const UNIT_MS: Record<WaitUnit, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
  weeks: 7 * 86_400_000,
};

export const durationSchema = z.object({
  amount: z.number().int().min(1).max(365),
  unit: z.enum(WAIT_UNITS),
});
export type FlowDuration = z.infer<typeof durationSchema>;

export function durationToMs(d: FlowDuration): number {
  return d.amount * UNIT_MS[d.unit];
}

export const ENTRY_POLICIES = ['once', 'after_exit', 'always'] as const;
export type EntryPolicy = (typeof ENTRY_POLICIES)[number];

export const triggerConfigSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('lead_imported'),
    mxFilter: z.enum(['all', 'google', 'microsoft', 'other']).default('all'),
    onlyValidated: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal('manual_batch'),
    mxFilter: z.enum(['all', 'google', 'microsoft', 'other']).default('all'),
  }),
  z.object({
    kind: z.literal('mx_segment'),
    mxFilter: z.enum(['google', 'microsoft', 'other']).default('google'),
    roleContains: z.string().max(200).default(''),
  }),
  z.object({
    kind: z.literal('schedule'),
    dailyAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('09:00'),
    timezone: z.string().min(1).max(64).default('America/Sao_Paulo'),
  }),
]);
export type FlowTrigger = z.infer<typeof triggerConfigSchema>;

export const conditionConfigSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('replied'),
  }),
  z.object({
    kind: z.literal('ai_category'),
    category: z.enum(['interested', 'info_requested', 'ooo', 'not_interested']),
  }),
  z.object({
    kind: z.literal('mx_provider'),
    provider: z.enum(['google', 'microsoft', 'zoho', 'other']),
  }),
  z.object({
    kind: z.literal('lead_field'),
    field: z.enum(['role_title', 'company', 'website', 'email', 'tag']),
    op: z.enum(['contains', 'not_contains', 'equals', 'is_set']),
    value: z.string().max(300).default(''),
  }),
]);
export type FlowCondition = z.infer<typeof conditionConfigSchema>;

export const AUTOMATION_NODE_HANDLES = {
  trigger: ['next'],
  send_email: ['next'],
  wait: ['next', 'timeout'],
  condition: ['yes', 'no'],
  split: ['a', 'b'],
  update_lead: ['next'],
  webhook: ['next'],
  exit: [],
} as const;

export type AutomationNodeType = keyof typeof AUTOMATION_NODE_HANDLES;

const baseNode = {
  id: AUTOMATION_NODE_ID,
  position: positionSchema,
  name: z.string().max(120).optional(),
};

export const automationNodeSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseNode,
    type: z.literal('trigger'),
    data: z.object({
      trigger: triggerConfigSchema,
      entryPolicy: z.enum(ENTRY_POLICIES).default('once'),
    }),
  }),
  z.object({
    ...baseNode,
    type: z.literal('send_email'),
    data: z.object({
      subject: z.string().max(300).default(''),
      bodyText: z.string().max(50_000).default(''),
      isReplyInThread: z.boolean().default(false),
      plainTextOnly: z.boolean().default(true),
      preferredMxGroup: z.enum(['auto', 'google', 'microsoft', 'other']).default('auto'),
    }),
  }),
  z.object({
    ...baseNode,
    type: z.literal('wait'),
    data: z.discriminatedUnion('mode', [
      z.object({
        mode: z.literal('duration'),
        duration: durationSchema,
      }),
      z.object({
        mode: z.literal('until_reply'),
        timeout: durationSchema,
      }),
    ]),
  }),
  z.object({
    ...baseNode,
    type: z.literal('condition'),
    data: z.object({
      condition: conditionConfigSchema,
    }),
  }),
  z.object({
    ...baseNode,
    type: z.literal('split'),
    data: z.object({
      percentA: z.number().int().min(10).max(90).default(50),
      labelA: z.string().max(40).default('Ramo A'),
      labelB: z.string().max(40).default('Ramo B'),
    }),
  }),
  z.object({
    ...baseNode,
    type: z.literal('update_lead'),
    data: z.object({
      action: z.enum(['add_tag', 'set_custom_var', 'add_suppression']).default('add_tag'),
      key: z.string().max(120).default('tag'),
      value: z.string().max(300).default(''),
    }),
  }),
  z.object({
    ...baseNode,
    type: z.literal('webhook'),
    data: z.object({
      url: z.string().max(2000).default(''),
      eventLabel: z.string().max(120).default('overb2b.automation.step'),
    }),
  }),
  z.object({
    ...baseNode,
    type: z.literal('exit'),
    data: z.object({
      outcome: z.enum(['end', 'goal']).default('end'),
    }),
  }),
]);

export type AutomationNode = z.infer<typeof automationNodeSchema>;
export type AutomationNodeOf<T extends AutomationNodeType> = Extract<AutomationNode, { type: T }>;

export const automationEdgeSchema = z.object({
  id: z.string().min(1).max(128),
  from: AUTOMATION_NODE_ID,
  to: AUTOMATION_NODE_ID,
  handle: z.string().min(1).max(24).default('next'),
});
export type AutomationEdge = z.infer<typeof automationEdgeSchema>;

export const automationDefinitionSchema = z.object({
  version: z.literal(1).default(1),
  nodes: z.array(automationNodeSchema).max(AUTOMATION_MAX_NODES),
  edges: z.array(automationEdgeSchema).max(AUTOMATION_MAX_NODES * 2),
});
export type AutomationDefinition = z.infer<typeof automationDefinitionSchema>;

export interface AutomationIssue {
  code:
    | 'no_trigger'
    | 'many_triggers'
    | 'duplicate_node'
    | 'duplicate_edge'
    | 'unknown_node'
    | 'unknown_handle'
    | 'self_loop'
    | 'handle_taken'
    | 'unreachable'
    | 'loop_without_wait'
    | 'dangling'
    | 'email_subject'
    | 'email_body'
    | 'webhook_url';
  nodeId?: string;
  edgeId?: string;
}

export function requiredHandlesForNode(node: AutomationNode): readonly string[] {
  if (node.type === 'exit') return [];
  if (node.type === 'wait') {
    return node.data.mode === 'until_reply' ? ['next', 'timeout'] : ['next'];
  }
  return AUTOMATION_NODE_HANDLES[node.type];
}

export function validateAutomationDefinition(def: AutomationDefinition): AutomationIssue[] {
  const issues: AutomationIssue[] = [];
  const byId = new Map<string, AutomationNode>();

  for (const node of def.nodes) {
    if (byId.has(node.id)) {
      issues.push({ code: 'duplicate_node', nodeId: node.id });
    }
    byId.set(node.id, node);
  }

  const triggers = def.nodes.filter((n) => n.type === 'trigger');
  if (triggers.length === 0) issues.push({ code: 'no_trigger' });
  if (triggers.length > 1) {
    for (const extra of triggers.slice(1)) {
      issues.push({ code: 'many_triggers', nodeId: extra.id });
    }
  }

  const seenEdge = new Set<string>();
  const taken = new Set<string>();
  const outgoing = new Map<string, string[]>();

  for (const edge of def.edges) {
    if (seenEdge.has(edge.id)) issues.push({ code: 'duplicate_edge', edgeId: edge.id });
    seenEdge.add(edge.id);

    const from = byId.get(edge.from);
    if (!from || !byId.has(edge.to)) {
      issues.push({ code: 'unknown_node', edgeId: edge.id });
      continue;
    }
    if (edge.from === edge.to) {
      issues.push({ code: 'self_loop', edgeId: edge.id, nodeId: edge.from });
    }

    const allowed: readonly string[] = AUTOMATION_NODE_HANDLES[from.type];
    if (!allowed.includes(edge.handle)) {
      issues.push({ code: 'unknown_handle', edgeId: edge.id, nodeId: edge.from });
      continue;
    }

    const handleKey = `${edge.from}:${edge.handle}`;
    if (taken.has(handleKey)) {
      issues.push({ code: 'handle_taken', edgeId: edge.id, nodeId: edge.from });
    }
    taken.add(handleKey);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  // Reachability from trigger
  const root = triggers[0];
  if (root) {
    const visited = new Set<string>([root.id]);
    const stack = [root.id];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      for (const nxt of outgoing.get(curr) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
    for (const node of def.nodes) {
      if (!visited.has(node.id)) {
        issues.push({ code: 'unreachable', nodeId: node.id });
      }
    }
  }

  // Security: prevent infinite non-waiting loops on the worker
  const visitState = new Map<string, 'open' | 'done'>();
  const findCycleWithoutWait = (id: string): string | null => {
    visitState.set(id, 'open');
    for (const nxt of outgoing.get(id) ?? []) {
      if (byId.get(nxt)?.type === 'wait' || nxt === id) continue;
      const st = visitState.get(nxt);
      if (st === 'open') return nxt;
      if (!st) {
        const hit = findCycleWithoutWait(nxt);
        if (hit) return hit;
      }
    }
    visitState.set(id, 'done');
    return null;
  };

  for (const node of def.nodes) {
    if (node.type === 'wait' || visitState.has(node.id)) continue;
    const hit = findCycleWithoutWait(node.id);
    if (hit) {
      issues.push({ code: 'loop_without_wait', nodeId: hit });
      break;
    }
  }

  // Per-node completeness checks
  for (const node of def.nodes) {
    const reqHandles = requiredHandlesForNode(node);
    for (const h of reqHandles) {
      if (!taken.has(`${node.id}:${h}`)) {
        issues.push({ code: 'dangling', nodeId: node.id });
        break;
      }
    }

    if (node.type === 'send_email') {
      if (!node.data.subject.trim()) {
        issues.push({ code: 'email_subject', nodeId: node.id });
      }
      if (!node.data.bodyText.trim()) {
        issues.push({ code: 'email_body', nodeId: node.id });
      }
    }

    if (node.type === 'webhook') {
      const url = node.data.url.trim();
      if (!url || !/^https?:\/\/.+/i.test(url)) {
        issues.push({ code: 'webhook_url', nodeId: node.id });
      }
    }
  }

  return issues;
}

export function nextAutomationNodeId(
  def: AutomationDefinition,
  nodeId: string,
  handle: string = 'next',
): string | null {
  const edge = def.edges.find((e) => e.from === nodeId && e.handle === handle);
  return edge?.to ?? null;
}

export function getAutomationNodeById(
  def: AutomationDefinition,
  nodeId: string,
): AutomationNode | undefined {
  return def.nodes.find((n) => n.id === nodeId);
}

export function getAutomationTrigger(
  def: AutomationDefinition,
): AutomationNodeOf<'trigger'> | undefined {
  return def.nodes.find((n): n is AutomationNodeOf<'trigger'> => n.type === 'trigger');
}

export function emptyAutomationDefinition(): AutomationDefinition {
  return {
    version: 1,
    nodes: [
      {
        id: 'trigger',
        type: 'trigger',
        name: 'Entrada de Leads',
        position: { x: 0, y: 0 },
        data: {
          trigger: { kind: 'lead_imported', mxFilter: 'all', onlyValidated: true },
          entryPolicy: 'once',
        },
      },
    ],
    edges: [],
  };
}
