'use client';

import React, { createContext, memo, useContext } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  CircleStop,
  Clock,
  Flag,
  GitBranch,
  Mail,
  Split,
  Tag,
  Webhook,
  Zap,
} from 'lucide-react';
import type { AutomationNode, AutomationNodeType } from '@overb2b/core/automations';
import {
  NODE_TYPE_LABEL,
  handleLabelPT,
  nodeSummaryPT,
  visibleHandlesForNode,
  type NodeStat,
} from './graph-helpers';

export type FlowNode = Node<{ node: AutomationNode }, AutomationNodeType>;

export const CanvasContext = createContext<{
  stats: Map<string, NodeStat>;
  issues: Set<string>;
}>({
  stats: new Map(),
  issues: new Set(),
});

export const NODE_TONE: Record<
  AutomationNodeType,
  'start' | 'message' | 'time' | 'logic' | 'audience' | 'integration' | 'end'
> = {
  trigger: 'start',
  send_email: 'message',
  wait: 'time',
  condition: 'logic',
  split: 'logic',
  update_lead: 'audience',
  webhook: 'integration',
  exit: 'end',
};

export function NodeGlyph({
  type,
  goal = false,
  size = 16,
}: {
  type: AutomationNodeType;
  goal?: boolean;
  size?: number;
}) {
  switch (type) {
    case 'trigger':
      return <Zap size={size} />;
    case 'send_email':
      return <Mail size={size} />;
    case 'wait':
      return <Clock size={size} />;
    case 'condition':
      return <GitBranch size={size} />;
    case 'split':
      return <Split size={size} />;
    case 'update_lead':
      return <Tag size={size} />;
    case 'webhook':
      return <Webhook size={size} />;
    case 'exit':
      return goal ? <Flag size={size} /> : <CircleStop size={size} />;
  }
}

export function NodeTile({
  type,
  goal = false,
  size = 'md',
}: {
  type: AutomationNodeType;
  goal?: boolean;
  size?: 'sm' | 'md';
}) {
  const tone = goal ? 'goal' : NODE_TONE[type];
  return (
    <span className={`ob-auto-tile tone-${tone} ${size}`} aria-hidden="true">
      <NodeGlyph type={type} goal={goal} size={size === 'sm' ? 14 : 17} />
    </span>
  );
}

function NodeCard({ data, selected }: NodeProps<FlowNode>) {
  const { stats, issues } = useContext(CanvasContext);
  const node = data.node;
  const stat = stats.get(node.id);
  const hasIssue = issues.has(node.id);
  const goal = node.type === 'exit' && node.data.outcome === 'goal';
  const handles = visibleHandlesForNode(node);
  const branches = handles.length > 1;
  const typeLabel = NODE_TYPE_LABEL[node.type];
  const summary = nodeSummaryPT(node);

  const cls = [
    'ob-auto-node',
    `tone-${goal ? 'goal' : NODE_TONE[node.type]}`,
    selected ? 'selected' : '',
    hasIssue ? 'has-issue' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls}>
      {node.type !== 'trigger' && (
        <Handle type="target" position={Position.Top} id="in" />
      )}

      <div className="ob-auto-node-head">
        <NodeTile type={node.type} goal={goal} />
        <div className="ob-auto-node-titles">
          <span className="ob-auto-node-type">{typeLabel}</span>
          <span className="ob-auto-node-name">{node.name || typeLabel}</span>
          <span className="ob-auto-node-summary" title={summary}>
            {summary}
          </span>
        </div>
        {stat && stat.entered > 0 && (
          <span className="ob-auto-node-count" title="Leads que passaram por este bloco">
            {stat.entered}
          </span>
        )}
      </div>

      {hasIssue && (
        <div className="ob-auto-node-issue">
          <span aria-hidden="true" />
          Requer ajuste
        </div>
      )}

      {branches ? (
        <div className="ob-auto-node-ports">
          {handles.map((h) => (
            <div key={h} className={`ob-auto-node-port port-${h}`}>
              <span className="truncate">{handleLabelPT(h, node)}</span>
              {stat?.byHandle[h] !== undefined && (
                <span className="ob-auto-node-port-count">{stat.byHandle[h]}</span>
              )}
              <Handle
                type="source"
                position={Position.Bottom}
                id={h}
                style={{ left: '50%' }}
              />
            </div>
          ))}
        </div>
      ) : handles.length === 1 ? (
        <Handle type="source" position={Position.Bottom} id="next" />
      ) : null}
    </div>
  );
}

const MemoCard = memo(NodeCard);

export const NODE_TYPES: Record<AutomationNodeType, typeof MemoCard> = {
  trigger: MemoCard,
  send_email: MemoCard,
  wait: MemoCard,
  condition: MemoCard,
  split: MemoCard,
  update_lead: MemoCard,
  webhook: MemoCard,
  exit: MemoCard,
};
