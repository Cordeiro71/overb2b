'use client';

import React, { useState } from 'react';
import { previewSpintax } from '@/lib/preview';
import { Eye, Sparkles, Trash2, Wand2 } from 'lucide-react';
import type {
  AutomationNode,
  AutomationNodeOf,
  FlowCondition,
  FlowTrigger,
  WaitUnit,
} from '@overb2b/core/automations';
import { NODE_TYPE_LABEL } from './graph-helpers';
import { NodeTile } from './nodes';
import { MailboxStatusBadge, MxBadge } from '@/components/ui';

export interface MailboxSelectItem {
  id: string;
  email: string;
  mx_group: string;
  status: string;
  daily_limit: number;
}

export interface FlowGlobalSettings {
  name: string;
  description: string;
  mxRoutingEnabled: boolean;
  plainTextOnly: boolean;
  stopOnReply: boolean;
  stopOnDomainReply: boolean;
  minDelayMinutes: number;
  maxDelayMinutes: number;
  sendWindowStart: string;
  sendWindowEnd: string;
  mailboxIds: string[];
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid grid-flow-col auto-cols-fr border border-line bg-canvas p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          aria-pressed={value === o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`px-2 py-1.5 text-xs font-semibold transition ${
            value === o.value ? 'bg-ink text-white ' : 'text-copy hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---- Send Email Inspector with 1-click Merge Chips + Gemini AI Copywriter ---- */

function SendEmailInspector({
  node,
  onChange,
}: {
  node: AutomationNodeOf<'send_email'>;
  onChange: (next: AutomationNodeOf<'send_email'>) => void;
}) {
  const d = node.data;
  const set = (patch: Partial<AutomationNodeOf<'send_email'>['data']>) =>
    onChange({ ...node, data: { ...d, ...patch } });

  const [aiOpen, setAiOpen] = useState(false);
  const [offer, setOffer] = useState('');
  const [audience, setAudience] = useState('');
  const [stepKind, setStepKind] = useState<'opening' | 'followup' | 'breakup'>(
    d.isReplyInThread ? 'followup' : 'opening',
  );
  const [tone, setTone] = useState<'direto' | 'consultivo' | 'executivo'>('direto');
  const [generating, setGenerating] = useState(false);
  const [aiError, setAiError] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [previewTick, setPreviewTick] = useState(0);

  function insertToken(token: string) {
    set({ bodyText: `${d.bodyText}${d.bodyText.endsWith(' ') || !d.bodyText ? '' : ' '}${token}` });
  }

  async function handleGenerateAi() {
    if (!offer.trim()) return;
    setGenerating(true);
    setAiError('');
    try {
      const res = await fetch('/api/automations/generate-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offer, targetAudience: audience, stepKind, tone }),
      });
      const data = (await res.json()) as { subject?: string; bodyText?: string; error?: string };
      if (!res.ok) {
        setAiError(data.error || 'Falha ao gerar copy com IA.');
        return;
      }
      if (data.subject && data.bodyText) {
        set({
          subject: data.subject,
          bodyText: data.bodyText,
          isReplyInThread: stepKind !== 'opening',
        });
        setAiOpen(false);
      }
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* AI Copywriter collapsible panel */}
      <div className="border border-rule bg-soft/50 p-3">
        <button
          type="button"
          onClick={() => setAiOpen((v) => !v)}
          className="flex w-full items-center justify-between text-xs font-semibold text-ink"
        >
          <span className="inline-flex items-center gap-1.5">
            <Wand2 className="h-3.5 w-3.5" /> Escrever Copy com IA OverRoi (Spintax + Plain-Text)
          </span>
          <span>{aiOpen ? 'Fechar' : 'Abrir'}</span>
        </button>

        {aiOpen && (
          <div className="mt-3 space-y-2.5">
            {aiError && (
              <div className="border border-line bg-negative px-2.5 py-1.5 text-[11px] font-medium text-danger">
                {aiError}
              </div>
            )}
            <input
              aria-label="Oferta"
              value={offer}
              onChange={(e) => setOffer(e.target.value)}
              placeholder="O que você oferece? Ex: gerar 15 reuniões B2B/mês..."
              className="w-full border border-rule bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              aria-label="Público"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              placeholder="Para quem? Ex: CTOs de Fintechs ou Diretores Industriais"
              className="w-full border border-rule bg-white px-2.5 py-1.5 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Etapa"
                value={stepKind}
                onChange={(e) => setStepKind(e.target.value as typeof stepKind)}
                className="border border-rule bg-white px-2 py-1.5 text-xs"
              >
                <option value="opening">1º Toque (Abertura)</option>
                <option value="followup">Follow-up na Thread</option>
                <option value="breakup">Breakup (Último toque)</option>
              </select>
              <select
                aria-label="Tom da mensagem"
                value={tone}
                onChange={(e) => setTone(e.target.value as typeof tone)}
                className="border border-rule bg-white px-2 py-1.5 text-xs"
              >
                <option value="direto">Tom Direto</option>
                <option value="consultivo">Tom Consultivo</option>
                <option value="executivo">Tom Executivo</option>
              </select>
            </div>
            <button
              type="button"
              disabled={generating || !offer.trim()}
              onClick={handleGenerateAi}
              className="flex w-full items-center justify-center gap-1.5 bg-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-action disabled:opacity-60"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {generating ? 'Gerando copy...' : 'Gerar Copy Agora'}
            </button>
          </div>
        )}
      </div>

      <div>
        <label htmlFor="assunto" className="mb-1 block text-xs font-semibold text-copy">
          Assunto *
        </label>
        <input
          id="assunto"
          value={d.subject}
          onChange={(e) => set({ subject: e.target.value })}
          placeholder="{Dúvida rápida|Pergunta rápida} sobre {{company}}"
          className="w-full border border-rule px-3 py-2 text-xs font-medium focus:border-accent"
        />
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label htmlFor="corpo" className="text-xs font-semibold text-copy">
            Corpo (Plain-Text) *
          </label>
          <button
            type="button"
            onClick={() => {
              setShowPreview((v) => !v);
              setPreviewTick((t) => t + 1);
            }}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
          >
            <Eye className="h-3 w-3" /> {showPreview ? 'Ocultar prévia' : 'Ver prévia'}
          </button>
        </div>

        {/* 1-click variable & Spintax insertion chips */}
        <div className="mb-2 flex flex-wrap gap-1">
          {[
            { label: '+ Nome', token: '{{first_name|tudo bem}}' },
            { label: '+ Empresa', token: '{{company|sua empresa}}' },
            { label: '+ Cargo', token: '{{role}}' },
            { label: '+ Spintax Olá', token: '{Olá|Oi|Bom dia}' },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => insertToken(chip.token)}
              className="border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-copy hover:border-rule hover:bg-soft"
            >
              {chip.label}
            </button>
          ))}
        </div>

        <textarea
          id="corpo"
          rows={7}
          value={d.bodyText}
          onChange={(e) => set({ bodyText: e.target.value })}
          placeholder="Escreva um e-mail curto e natural (60 a 110 palavras)..."
          className="w-full border border-rule p-2.5 text-xs leading-relaxed focus:border-accent"
        />

        {showPreview && (
          <div key={previewTick} className="mt-2 border border-dashed border-rule bg-canvas p-3 text-xs">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-semibold text-accent">Prévia do e-mail</span>
              <button
                type="button"
                onClick={() => setPreviewTick((t) => t + 1)}
                className="text-[11px] font-semibold text-accent hover:underline"
              >
                Sortear outra variação
              </button>
            </div>
            <p className="font-semibold text-ink">
              {d.isReplyInThread ? 'Re: ' : ''}
              {previewSpintax(d.subject, previewTick)}
            </p>
            <pre className="mt-1.5 whitespace-pre-wrap font-sans text-copy">
              {previewSpintax(d.bodyText, previewTick)}
            </pre>
          </div>
        )}
      </div>

      <div className="space-y-2 border border-line bg-canvas p-3 text-xs">
        <label className="flex items-center gap-2 font-medium text-copy">
          <input
            type="checkbox"
            checked={d.isReplyInThread}
            onChange={(e) => set({ isReplyInThread: e.target.checked })}
          />
          Enviar como resposta na mesma thread (Re:)
        </label>
        <label className="flex items-center gap-2 font-medium text-copy">
          <input
            type="checkbox"
            checked={d.plainTextOnly}
            onChange={(e) => set({ plainTextOnly: e.target.checked })}
          />
          Plain-text puro (sem pixel de abertura)
        </label>
      </div>

      <div>
        <label
          htmlFor="preferencia-de-caixa-remetente-mx"
          className="mb-1 block text-xs font-semibold text-copy"
        >
          Preferência de Caixa Remetente (MX)
        </label>
        <select
          id="preferencia-de-caixa-remetente-mx"
          value={d.preferredMxGroup}
          onChange={(e) =>
            set({
              preferredMxGroup: e.target
                .value as AutomationNodeOf<'send_email'>['data']['preferredMxGroup'],
            })
          }
          className="w-full border border-rule px-3 py-2 text-xs"
        >
          <option value="auto">Automático (MX Routing / ESP Matching)</option>
          <option value="google">Forçar caixa Google Workspace</option>
          <option value="microsoft">Forçar caixa Microsoft 365</option>
          <option value="other">Forçar caixa SMTP Privado</option>
        </select>
      </div>
    </div>
  );
}

/* ---- Main Node Inspector ---- */

export function NodeInspector({
  node,
  onChange,
  onDelete,
}: {
  node: AutomationNode;
  onChange: (next: AutomationNode) => void;
  onDelete: () => void;
}) {
  const goal = node.type === 'exit' && node.data.outcome === 'goal';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-line pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <NodeTile type={node.type} goal={goal} size="sm" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
              {NODE_TYPE_LABEL[node.type]}
            </p>
            <p className="truncate text-sm font-bold text-ink">
              {node.name || NODE_TYPE_LABEL[node.type]}
            </p>
          </div>
        </div>
        {node.type !== 'trigger' && (
          <button
            type="button"
            onClick={onDelete}
            title="Excluir bloco"
            className="border border-line bg-negative p-1.5 text-danger hover:bg-negative"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div>
        <label htmlFor="nome-do-bloco" className="mb-1 block text-xs font-semibold text-copy">
          Nome do Bloco
        </label>
        <input
          id="nome-do-bloco"
          value={node.name || ''}
          onChange={(e) => onChange({ ...node, name: e.target.value })}
          placeholder={NODE_TYPE_LABEL[node.type]}
          className="w-full border border-rule px-3 py-1.5 text-xs focus:border-accent"
        />
      </div>

      {node.type === 'trigger' && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="como-o-lead-entra-no-fluxo"
              className="mb-1 block text-xs font-semibold text-copy"
            >
              Como o lead entra no fluxo
            </label>
            <select
              id="como-o-lead-entra-no-fluxo"
              value={node.data.trigger.kind}
              onChange={(e) => {
                const kind = e.target.value as FlowTrigger['kind'];
                let nextTrigger: FlowTrigger;
                if (kind === 'lead_imported') {
                  nextTrigger = { kind, mxFilter: 'all', onlyValidated: true };
                } else if (kind === 'manual_batch') {
                  nextTrigger = { kind, mxFilter: 'all' };
                } else if (kind === 'mx_segment') {
                  nextTrigger = { kind, mxFilter: 'google', roleContains: '' };
                } else {
                  nextTrigger = { kind: 'schedule', dailyAt: '09:00', timezone: 'America/Sao_Paulo' };
                }
                onChange({ ...node, data: { ...node.data, trigger: nextTrigger } });
              }}
              className="w-full border border-rule px-3 py-2 text-xs"
            >
              <option value="lead_imported">Lead válido importado (automático no CSV)</option>
              <option value="manual_batch">Inscrição manual / em lote</option>
              <option value="mx_segment">Segmento por provedor MX</option>
              <option value="schedule">Agendamento diário</option>
            </select>
          </div>

          {'mxFilter' in node.data.trigger && (
            <div>
              <label
                htmlFor="filtrar-provedor-mx-na-entrada"
                className="mb-1 block text-xs font-semibold text-copy"
              >
                Filtrar provedor MX na entrada
              </label>
              <select
                id="filtrar-provedor-mx-na-entrada"
                value={node.data.trigger.mxFilter}
                onChange={(e) => {
                  const t = node.data.trigger;
                  if ('mxFilter' in t) {
                    onChange({
                      ...node,
                      data: {
                        ...node.data,
                        trigger: { ...t, mxFilter: e.target.value as never },
                      },
                    });
                  }
                }}
                className="w-full border border-rule px-3 py-2 text-xs"
              >
                {node.data.trigger.kind !== 'mx_segment' && (
                  <option value="all">Todos os provedores (Misto)</option>
                )}
                <option value="google">Apenas Google Workspace / Gmail</option>
                <option value="microsoft">Apenas Microsoft 365 / Outlook</option>
                <option value="other">Apenas SMTP / PMEs BR</option>
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">Política de reentrada</label>
            <Segmented
              value={node.data.entryPolicy}
              options={[
                { value: 'once', label: 'Uma vez' },
                { value: 'after_exit', label: 'Após sair' },
                { value: 'always', label: 'Sempre' },
              ]}
              onChange={(entryPolicy) => onChange({ ...node, data: { ...node.data, entryPolicy } })}
            />
          </div>
        </div>
      )}

      {node.type === 'send_email' && (
        <SendEmailInspector node={node} onChange={(next) => onChange(next)} />
      )}

      {node.type === 'wait' && (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">Tipo de Espera</label>
            <Segmented
              value={node.data.mode}
              options={[
                { value: 'duration', label: 'Tempo fixo' },
                { value: 'until_reply', label: 'Aguardar Resposta' },
              ]}
              onChange={(mode) =>
                onChange({
                  ...node,
                  data:
                    mode === 'duration'
                      ? { mode: 'duration', duration: { amount: 3, unit: 'days' } }
                      : { mode: 'until_reply', timeout: { amount: 3, unit: 'days' } },
                })
              }
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-copy">
              {node.data.mode === 'until_reply' ? 'Prazo máximo sem resposta' : 'Duração da pausa'}
            </label>
            <div className="flex gap-2">
              <input
                aria-label="Duração"
                type="number"
                min={1}
                max={365}
                value={
                  node.data.mode === 'until_reply' ? node.data.timeout.amount : node.data.duration.amount
                }
                onChange={(e) => {
                  const amount = Math.max(1, Number(e.target.value) || 1);
                  onChange({
                    ...node,
                    data:
                      node.data.mode === 'until_reply'
                        ? { mode: 'until_reply', timeout: { ...node.data.timeout, amount } }
                        : { mode: 'duration', duration: { ...node.data.duration, amount } },
                  });
                }}
                className="w-20 border border-rule px-3 py-2 text-xs font-semibold"
              />
              <select
                aria-label="Unidade de tempo"
                value={
                  node.data.mode === 'until_reply' ? node.data.timeout.unit : node.data.duration.unit
                }
                onChange={(e) => {
                  const unit = e.target.value as WaitUnit;
                  onChange({
                    ...node,
                    data:
                      node.data.mode === 'until_reply'
                        ? { mode: 'until_reply', timeout: { ...node.data.timeout, unit } }
                        : { mode: 'duration', duration: { ...node.data.duration, unit } },
                  });
                }}
                className="flex-1 border border-rule px-3 py-2 text-xs"
              >
                <option value="minutes">Minutos</option>
                <option value="hours">Horas</option>
                <option value="days">Dias</option>
                <option value="weeks">Semanas</option>
              </select>
            </div>
            {node.data.mode === 'until_reply' && (
              <p className="mt-2 bg-caution p-2.5 text-[11px] leading-relaxed text-warning">
                Se o lead responder antes do prazo, o Worker desperta o fluxo na hora pela saída{' '}
                <strong>Respondeu</strong> (verde). Caso contrário, segue pela saída{' '}
                <strong>Sem resposta</strong> (âmbar).
              </p>
            )}
          </div>
        </div>
      )}

      {node.type === 'condition' && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="regra-de-ramificacao-sim-nao"
              className="mb-1 block text-xs font-semibold text-copy"
            >
              Regra de Ramificação (Sim / Não)
            </label>
            <select
              id="regra-de-ramificacao-sim-nao"
              value={node.data.condition.kind}
              onChange={(e) => {
                const kind = e.target.value as FlowCondition['kind'];
                let nextCond: FlowCondition;
                if (kind === 'replied') nextCond = { kind: 'replied' };
                else if (kind === 'ai_category')
                  nextCond = { kind: 'ai_category', category: 'interested' };
                else if (kind === 'mx_provider')
                  nextCond = { kind: 'mx_provider', provider: 'microsoft' };
                else
                  nextCond = {
                    kind: 'lead_field',
                    field: 'role_title',
                    op: 'contains',
                    value: 'diretor',
                  };
                onChange({ ...node, data: { condition: nextCond } });
              }}
              className="w-full border border-rule px-3 py-2 text-xs"
            >
              <option value="replied">Lead respondeu algum e-mail?</option>
              <option value="ai_category">Categoria IA na Unibox é...</option>
              <option value="mx_provider">Provedor MX do lead é...</option>
              <option value="lead_field">Campo do lead (Cargo / Empresa / Tag)</option>
            </select>
          </div>

          {node.data.condition.kind === 'ai_category' && (
            <select
              aria-label="Categoria da resposta"
              value={node.data.condition.category}
              onChange={(e) =>
                onChange({
                  ...node,
                  data: {
                    condition: {
                      kind: 'ai_category',
                      category: e.target.value as
                        'interested' | 'info_requested' | 'ooo' | 'not_interested',
                    },
                  },
                })
              }
              className="w-full border border-rule px-3 py-2 text-xs"
            >
              <option value="interested">Interessado (Lead Quente)</option>
              <option value="info_requested">Pediu mais informações</option>
              <option value="ooo">Ausente (Out of Office)</option>
              <option value="not_interested">Sem interesse</option>
            </select>
          )}

          {node.data.condition.kind === 'mx_provider' && (
            <select
              aria-label="Provedor MX"
              value={node.data.condition.provider}
              onChange={(e) =>
                onChange({
                  ...node,
                  data: {
                    condition: {
                      kind: 'mx_provider',
                      provider: e.target.value as 'google' | 'microsoft' | 'zoho' | 'other',
                    },
                  },
                })
              }
              className="w-full border border-rule px-3 py-2 text-xs"
            >
              <option value="microsoft">Microsoft 365 / Outlook (Enterprise)</option>
              <option value="google">Google Workspace / Gmail</option>
              <option value="other">SMTP Próprio / PMEs BR</option>
              <option value="zoho">Zoho Mail</option>
            </select>
          )}

          {node.data.condition.kind === 'lead_field' && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Campo do lead"
                  value={node.data.condition.field}
                  onChange={(e) =>
                    node.data.condition.kind === 'lead_field' &&
                    onChange({
                      ...node,
                      data: {
                        condition: {
                          ...node.data.condition,
                          field: e.target.value as
                            'role_title' | 'company' | 'website' | 'email' | 'tag',
                        },
                      },
                    })
                  }
                  className="border border-rule px-2 py-1.5 text-xs"
                >
                  <option value="role_title">Cargo</option>
                  <option value="company">Empresa</option>
                  <option value="website">Site</option>
                  <option value="email">E-mail</option>
                  <option value="tag">Tag / Variável</option>
                </select>
                <select
                  aria-label="Operador"
                  value={node.data.condition.op}
                  onChange={(e) =>
                    node.data.condition.kind === 'lead_field' &&
                    onChange({
                      ...node,
                      data: {
                        condition: {
                          ...node.data.condition,
                          op: e.target.value as 'contains' | 'not_contains' | 'equals' | 'is_set',
                        },
                      },
                    })
                  }
                  className="border border-rule px-2 py-1.5 text-xs"
                >
                  <option value="contains">contém</option>
                  <option value="not_contains">não contém</option>
                  <option value="equals">é igual a</option>
                  <option value="is_set">está preenchido</option>
                </select>
              </div>
              {node.data.condition.op !== 'is_set' && (
                <input
                  aria-label="Valor"
                  value={node.data.condition.value}
                  onChange={(e) =>
                    node.data.condition.kind === 'lead_field' &&
                    onChange({
                      ...node,
                      data: { condition: { ...node.data.condition, value: e.target.value } },
                    })
                  }
                  placeholder="Ex: diretor, cto, socio"
                  className="w-full border border-rule px-3 py-2 text-xs"
                />
              )}
            </div>
          )}
        </div>
      )}

      {node.type === 'split' && (
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex justify-between text-xs font-semibold text-copy">
              <span>
                {node.data.labelA}: {node.data.percentA}%
              </span>
              <span>
                {node.data.labelB}: {100 - node.data.percentA}%
              </span>
            </div>
            <input
              aria-label="Percentual do ramo A"
              type="range"
              min={10}
              max={90}
              step={5}
              value={node.data.percentA}
              onChange={(e) =>
                onChange({ ...node, data: { ...node.data, percentA: Number(e.target.value) } })
              }
              className="w-full accent-indigo-600"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="nome-ramo-a" className="mb-1 block text-[11px] font-semibold text-copy">
                Nome Ramo A
              </label>
              <input
                id="nome-ramo-a"
                value={node.data.labelA}
                onChange={(e) => onChange({ ...node, data: { ...node.data, labelA: e.target.value } })}
                className="w-full border border-rule px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="nome-ramo-b" className="mb-1 block text-[11px] font-semibold text-copy">
                Nome Ramo B
              </label>
              <input
                id="nome-ramo-b"
                value={node.data.labelB}
                onChange={(e) => onChange({ ...node, data: { ...node.data, labelB: e.target.value } })}
                className="w-full border border-rule px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
        </div>
      )}

      {node.type === 'update_lead' && (
        <div className="space-y-3">
          <div>
            <label htmlFor="acao-no-lead" className="mb-1 block text-xs font-semibold text-copy">
              Ação no Lead
            </label>
            <select
              id="acao-no-lead"
              value={node.data.action}
              onChange={(e) =>
                onChange({
                  ...node,
                  data: {
                    ...node.data,
                    action: e.target.value as 'add_tag' | 'set_custom_var' | 'add_suppression',
                  },
                })
              }
              className="w-full border border-rule px-3 py-2 text-xs"
            >
              <option value="add_tag">Aplicar Tag / Estágio</option>
              <option value="set_custom_var">Definir Propriedade Customizada</option>
              <option value="add_suppression">Mover para Lista de Supressão (Opt-out)</option>
            </select>
          </div>
          {node.data.action !== 'add_suppression' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                aria-label="Chave"
                value={node.data.key}
                onChange={(e) => onChange({ ...node, data: { ...node.data, key: e.target.value } })}
                placeholder="Chave (ex: tag)"
                className="border border-rule px-2.5 py-1.5 text-xs"
              />
              <input
                aria-label="Valor"
                value={node.data.value}
                onChange={(e) => onChange({ ...node, data: { ...node.data, value: e.target.value } })}
                placeholder="Valor (ex: vip)"
                className="border border-rule px-2.5 py-1.5 text-xs"
              />
            </div>
          )}
        </div>
      )}

      {node.type === 'webhook' && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="url-de-destino-post-json"
              className="mb-1 block text-xs font-semibold text-copy"
            >
              URL de Destino (POST JSON) *
            </label>
            <input
              id="url-de-destino-post-json"
              type="url"
              value={node.data.url}
              onChange={(e) => onChange({ ...node, data: { ...node.data, url: e.target.value } })}
              placeholder="https://n8n.seudominio.com/webhook/overb2b"
              className="w-full border border-rule px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label htmlFor="nome-do-evento" className="mb-1 block text-xs font-semibold text-copy">
              Nome do Evento
            </label>
            <input
              id="nome-do-evento"
              value={node.data.eventLabel}
              onChange={(e) => onChange({ ...node, data: { ...node.data, eventLabel: e.target.value } })}
              placeholder="overb2b.hot_lead"
              className="w-full border border-rule px-3 py-2 text-xs font-mono"
            />
          </div>
          <p className="bg-soft p-2.5 text-[11px] text-ink">
            Ideal para disparar mensagens no WhatsApp (Evolution/OverZap), alertas no Slack ou criar card
            no CRM (LeadCore/Pipedrive).
          </p>
        </div>
      )}

      {node.type === 'exit' && (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-copy">Tipo de Saída</label>
          <Segmented
            value={node.data.outcome}
            options={[
              { value: 'end', label: 'Fim da Cadência' },
              { value: 'goal', label: 'Meta Alcançada' },
            ]}
            onChange={(outcome) => onChange({ ...node, data: { outcome } })}
          />
          <p className="text-[11px] text-muted">
            Saídas marcadas como <strong>Meta Alcançada</strong> ficam verdes no canvas e são
            contabilizadas separadamente como conversão.
          </p>
        </div>
      )}
    </div>
  );
}

/* ---- Resting Flow Settings Inspector (when no node is selected) ---- */

export function FlowSettingsPanel({
  settings,
  mailboxes,
  onChange,
}: {
  settings: FlowGlobalSettings;
  mailboxes: MailboxSelectItem[];
  onChange: (patch: Partial<FlowGlobalSettings>) => void;
}) {
  function toggleMailbox(id: string) {
    const exists = settings.mailboxIds.includes(id);
    onChange({
      mailboxIds: exists ? settings.mailboxIds.filter((x) => x !== id) : [...settings.mailboxIds, id],
    });
  }

  return (
    <div className="space-y-4">
      <div className="border-b border-line pb-3">
        <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
          Configurações do Fluxo
        </p>
        <p className="text-sm font-bold text-ink">Regras de Disparo & Caixas</p>
      </div>

      <div>
        <label htmlFor="nome-do-fluxo" className="mb-1 block text-xs font-semibold text-copy">
          Nome do Fluxo
        </label>
        <input
          id="nome-do-fluxo"
          value={settings.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className="w-full border border-rule px-3 py-1.5 text-xs font-medium"
        />
      </div>

      <div>
        <label htmlFor="descricao" className="mb-1 block text-xs font-semibold text-copy">
          Descrição
        </label>
        <textarea
          id="descricao"
          rows={2}
          value={settings.description}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="Objetivo, persona ou oferta desta sequência..."
          className="w-full border border-rule p-2 text-xs"
        />
      </div>

      <div className="space-y-2 border border-line bg-canvas p-3 text-xs">
        <label className="flex items-center gap-2 font-medium text-copy">
          <input
            type="checkbox"
            checked={settings.mxRoutingEnabled}
            onChange={(e) => onChange({ mxRoutingEnabled: e.target.checked })}
          />
          MX Routing automático (ESP Matching)
        </label>
        <label className="flex items-center gap-2 font-medium text-copy">
          <input
            type="checkbox"
            checked={settings.plainTextOnly}
            onChange={(e) => onChange({ plainTextOnly: e.target.checked })}
          />
          Plain-Text puro (sem pixel de abertura)
        </label>
        <label className="flex items-center gap-2 font-medium text-copy">
          <input
            type="checkbox"
            checked={settings.stopOnReply}
            onChange={(e) => onChange({ stopOnReply: e.target.checked })}
          />
          Parar cadência ao receber resposta
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="jitter-min-min" className="mb-1 block text-[11px] font-semibold text-copy">
            Intervalo mín. (min)
          </label>
          <input
            id="jitter-min-min"
            type="number"
            min={1}
            value={settings.minDelayMinutes}
            onChange={(e) => onChange({ minDelayMinutes: Number(e.target.value) || 1 })}
            className="w-full border border-rule px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="jitter-max-min" className="mb-1 block text-[11px] font-semibold text-copy">
            Intervalo máx. (min)
          </label>
          <input
            id="jitter-max-min"
            type="number"
            min={2}
            value={settings.maxDelayMinutes}
            onChange={(e) => onChange({ maxDelayMinutes: Number(e.target.value) || 2 })}
            className="w-full border border-rule px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="inicio-janela" className="mb-1 block text-[11px] font-semibold text-copy">
            Início dos envios
          </label>
          <input
            id="inicio-janela"
            type="time"
            value={settings.sendWindowStart}
            onChange={(e) => onChange({ sendWindowStart: e.target.value })}
            className="w-full border border-rule px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="fim-janela" className="mb-1 block text-[11px] font-semibold text-copy">
            Fim dos envios
          </label>
          <input
            id="fim-janela"
            type="time"
            value={settings.sendWindowEnd}
            onChange={(e) => onChange({ sendWindowEnd: e.target.value })}
            className="w-full border border-rule px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-copy">
          Caixas em Rotação ({settings.mailboxIds.length})
        </label>
        <div className="max-h-48 space-y-1.5 overflow-y-auto">
          {mailboxes.length === 0 ? (
            <p className="text-xs text-muted">Nenhuma caixa cadastrada.</p>
          ) : (
            mailboxes.map((m) => (
              <label
                key={m.id}
                className="flex cursor-pointer items-center justify-between border border-line px-2.5 py-2 text-[11px] hover:bg-canvas"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={settings.mailboxIds.includes(m.id)}
                    onChange={() => toggleMailbox(m.id)}
                  />
                  <span className="truncate font-medium text-ink">{m.email}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <MxBadge provider={m.mx_group} />
                  <MailboxStatusBadge status={m.status} />
                </span>
              </label>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
