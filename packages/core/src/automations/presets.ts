import type { AutomationDefinition, AutomationEdge } from './definition.js';

export type PresetKey = 'outbound_classic' | 'ab_offer_test' | 'mx_icp_routing' | 'cold_reactivation';

export interface AutomationPresetMeta {
  key: PresetKey;
  name: string;
  tagline: string;
  description: string;
  stepsCount: number;
  badge: string;
}

export const AUTOMATION_PRESETS: readonly AutomationPresetMeta[] = [
  {
    key: 'outbound_classic',
    name: 'Outbound B2B Clássico (3 Toques)',
    tagline: 'Mais usado em agências',
    description:
      'Cold email inicial em plain-text, aguarda resposta por 3 dias (se responder marca Meta + alerta CRM; se não responder dispara follow-up na thread + breakup).',
    stepsCount: 9,
    badge: 'Recomendado',
  },
  {
    key: 'ab_offer_test',
    name: 'Dividir tráfego (50 / 50)',
    tagline: 'Valide qual copy converte mais',
    description:
      'Divide os leads automaticamente entre abordagem de ROI direto (Ramo A) e abordagem de Estudo de Caso (Ramo B), seguido de follow-up unificado.',
    stepsCount: 8,
    badge: 'Divisão de tráfego',
  },
  {
    key: 'mx_icp_routing',
    name: 'Roteamento por MX (Enterprise vs Startup)',
    tagline: 'ESP Matching + Copy adaptada',
    description:
      'Identifica se o lead usa Microsoft 365 (corporativo) ou Google Workspace/PMEs e adapta tanto a caixa remetente quanto o tom da abordagem.',
    stepsCount: 9,
    badge: 'MX Routing',
  },
  {
    key: 'cold_reactivation',
    name: 'Decisores + Alerta CRM / WhatsApp',
    tagline: 'Filtro por cargo (C-Level / Diretor)',
    description:
      'Filtra automaticamente cargos de decisão (CTO, Diretor, Sócio), envia abordagem executiva com tag e notifica seu Slack/WhatsApp via Webhook.',
    stepsCount: 8,
    badge: 'Automação CRM',
  },
];

const ROW = 165;
const COL = 330;
const pos = (col: number, row: number) => ({ x: col * COL, y: row * ROW });
const link = (from: string, handle: string, to: string): AutomationEdge => ({
  id: `${from}:${handle}`,
  from,
  to,
  handle,
});

export function buildPresetDefinition(key: PresetKey): AutomationDefinition {
  switch (key) {
    case 'outbound_classic':
      return {
        version: 1,
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            name: 'Lead Válido Importado',
            position: pos(0, 0),
            data: {
              trigger: { kind: 'lead_imported', mxFilter: 'all', onlyValidated: true },
              entryPolicy: 'once',
            },
          },
          {
            id: 'email_1',
            type: 'send_email',
            name: 'Toque #1 — Abertura Curta',
            position: pos(0, 1),
            data: {
              subject: '{Dúvida rápida|Pergunta rápida} sobre {{company|sua operação}}',
              bodyText:
                '{Olá|Oi} {{first_name|tudo bem}},\n\nAcompanhei o trabalho da {{company|sua empresa}} e notei uma oportunidade clara de gerar reuniões B2B qualificadas com previsibilidade, sem depender só de anúncios pagos.\n\nFaz sentido trocarmos 10 minutos esta semana para eu te mostrar como funciona na prática?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'wait_reply_1',
            type: 'wait',
            name: 'Aguardar Resposta (3 dias)',
            position: pos(0, 2),
            data: {
              mode: 'until_reply',
              timeout: { amount: 3, unit: 'days' },
            },
          },
          {
            id: 'tag_replied',
            type: 'update_lead',
            name: 'Marcar Tag: Respondeu',
            position: pos(-1, 3),
            data: {
              action: 'add_tag',
              key: 'stage',
              value: 'respondeu_outbound',
            },
          },
          {
            id: 'exit_goal',
            type: 'exit',
            name: 'Meta: Lead Respondeu',
            position: pos(-1, 4),
            data: { outcome: 'goal' },
          },
          {
            id: 'email_2',
            type: 'send_email',
            name: 'Toque #2 — Follow-up na Thread',
            position: pos(1, 3),
            data: {
              subject: 'Dúvida rápida sobre {{company|sua operação}}',
              bodyText:
                '{{first_name|Olá}}, passando só para subir este e-mail caso tenha ficado perdido na caixa.\n\nSe preferir, posso enviar um resumo de 1 página por aqui mesmo — faz sentido?',
              isReplyInThread: true,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'wait_2',
            type: 'wait',
            name: 'Esperar 4 dias',
            position: pos(1, 4),
            data: {
              mode: 'duration',
              duration: { amount: 4, unit: 'days' },
            },
          },
          {
            id: 'email_3',
            type: 'send_email',
            name: 'Toque #3 — Breakup Leve',
            position: pos(1, 5),
            data: {
              subject: 'Dúvida rápida sobre {{company|sua operação}}',
              bodyText:
                '{{first_name|Olá}}, prometo que é meu último contato por aqui para não lotar sua caixa.\n\nSe acelerar a prospecção B2B da {{company|sua empresa}} entrar no radar nos próximos meses, é só responder este e-mail. Sucesso por aí!',
              isReplyInThread: true,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'exit_end',
            type: 'exit',
            name: 'Fim da Cadência',
            position: pos(1, 6),
            data: { outcome: 'end' },
          },
        ],
        edges: [
          link('trigger', 'next', 'email_1'),
          link('email_1', 'next', 'wait_reply_1'),
          link('wait_reply_1', 'next', 'tag_replied'),
          link('tag_replied', 'next', 'exit_goal'),
          link('wait_reply_1', 'timeout', 'email_2'),
          link('email_2', 'next', 'wait_2'),
          link('wait_2', 'next', 'email_3'),
          link('email_3', 'next', 'exit_end'),
        ],
      };

    case 'ab_offer_test':
      return {
        version: 1,
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            name: 'Entrada Dividir tráfego',
            position: pos(0, 0),
            data: {
              trigger: { kind: 'lead_imported', mxFilter: 'all', onlyValidated: true },
              entryPolicy: 'once',
            },
          },
          {
            id: 'split_1',
            type: 'split',
            name: 'Dividir tráfego — Oferta',
            position: pos(0, 1),
            data: { percentA: 50, labelA: 'Dor / ROI', labelB: 'Estudo de Caso' },
          },
          {
            id: 'email_a',
            type: 'send_email',
            name: 'Copy A — Dor & ROI Direto',
            position: pos(-1, 2),
            data: {
              subject: '{Ideia rápida|Sugestão} para reduzir CAC na {{company|sua empresa}}',
              bodyText:
                '{Olá|Oi} {{first_name|tudo bem}},\n\nA maioria dos times B2B que conversamos hoje está sofrendo com o aumento do custo por lead em mídia paga.\n\nMontamos uma operação outbound que gera reuniões qualificadas por uma fração do CAC atual. Vale uma conversa de 10 min?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'email_b',
            type: 'send_email',
            name: 'Copy B — Estudo de Caso',
            position: pos(1, 2),
            data: {
              subject: 'Como geramos 14 reuniões/mês para empresas como a {{company|sua}}',
              bodyText:
                '{Olá|Oi} {{first_name|tudo bem}},\n\nNo último trimestre ajudamos uma empresa do mesmo setor da {{company|sua}} a agendar 14 calls qualificadas/mês usando prospecção ativa hiper-segmentada.\n\nPosso compartilhar o passo a passo exato em um bate-papo rápido esta semana?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'wait_ab',
            type: 'wait',
            name: 'Esperar 3 dias',
            position: pos(0, 3),
            data: { mode: 'duration', duration: { amount: 3, unit: 'days' } },
          },
          {
            id: 'cond_reply',
            type: 'condition',
            name: 'Lead Respondeu?',
            position: pos(0, 4),
            data: { condition: { kind: 'replied' } },
          },
          {
            id: 'exit_goal',
            type: 'exit',
            name: 'Meta: Converteu',
            position: pos(-1, 5),
            data: { outcome: 'goal' },
          },
          {
            id: 'email_fu',
            type: 'send_email',
            name: 'Follow-up Unificado',
            position: pos(1, 5),
            data: {
              subject: 'Retomando meu e-mail anterior',
              bodyText:
                '{{first_name|Olá}}, conseguiu dar uma olhada no e-mail que mandei alguns dias atrás?\n\nSe não for você quem cuida de aquisição B2B na {{company|empresa}}, saberia me indicar com quem falar?',
              isReplyInThread: true,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'exit_end',
            type: 'exit',
            name: 'Fim do Teste',
            position: pos(1, 6),
            data: { outcome: 'end' },
          },
        ],
        edges: [
          link('trigger', 'next', 'split_1'),
          link('split_1', 'a', 'email_a'),
          link('split_1', 'b', 'email_b'),
          link('email_a', 'next', 'wait_ab'),
          link('email_b', 'next', 'wait_ab'),
          link('wait_ab', 'next', 'cond_reply'),
          link('cond_reply', 'yes', 'exit_goal'),
          link('cond_reply', 'no', 'email_fu'),
          link('email_fu', 'next', 'exit_end'),
        ],
      };

    case 'mx_icp_routing':
      return {
        version: 1,
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            name: 'Lead Misto Importado',
            position: pos(0, 0),
            data: {
              trigger: { kind: 'lead_imported', mxFilter: 'all', onlyValidated: true },
              entryPolicy: 'once',
            },
          },
          {
            id: 'cond_mx',
            type: 'condition',
            name: 'Usa Microsoft 365 (Enterprise)?',
            position: pos(0, 1),
            data: { condition: { kind: 'mx_provider', provider: 'microsoft' } },
          },
          {
            id: 'email_corp',
            type: 'send_email',
            name: 'Abordagem Executiva (via M365)',
            position: pos(-1, 2),
            data: {
              subject: 'Alinhamento comercial — {{company|Diretoria}}',
              bodyText:
                'Prezado(a) {{first_name|}},\n\nEntro em contato de forma objetiva: apoiamos diretorias comerciais de médias e grandes empresas na estruturação de prospecção B2B previsível com total conformidade.\n\nTeria 15 minutos na próxima semana para apresentarmos os resultados recentes do setor?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'microsoft',
            },
          },
          {
            id: 'email_startup',
            type: 'send_email',
            name: 'Abordagem Direta (via Google)',
            position: pos(1, 2),
            data: {
              subject: '{Ideia rápida|Pergunta rápida} para o comercial da {{company|vocês}}',
              bodyText:
                '{Oi|Olá} {{first_name|tudo bem}}!\n\nCurti bastante o momento da {{company|vocês}}. Ajudamos times enxutos a gerar pipeline B2B novo toda semana sem precisar contratar SDR agora.\n\nTopa um papo rápido de 10 min para eu te mostrar o modelo?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'google',
            },
          },
          {
            id: 'wait_reply',
            type: 'wait',
            name: 'Aguardar Resposta (3 dias)',
            position: pos(0, 3),
            data: { mode: 'until_reply', timeout: { amount: 3, unit: 'days' } },
          },
          {
            id: 'exit_goal',
            type: 'exit',
            name: 'Meta: Resposta Capturada',
            position: pos(-1, 4),
            data: { outcome: 'goal' },
          },
          {
            id: 'email_fu',
            type: 'send_email',
            name: 'Follow-up na Thread',
            position: pos(1, 4),
            data: {
              subject: 'Seguindo nossa conversa anterior',
              bodyText:
                '{{first_name|Olá}}, só reforçando meu último contato. Posso enviar um material curto de 1 minuto de leitura por aqui?',
              isReplyInThread: true,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'exit_end',
            type: 'exit',
            name: 'Fim do Fluxo',
            position: pos(1, 5),
            data: { outcome: 'end' },
          },
        ],
        edges: [
          link('trigger', 'next', 'cond_mx'),
          link('cond_mx', 'yes', 'email_corp'),
          link('cond_mx', 'no', 'email_startup'),
          link('email_corp', 'next', 'wait_reply'),
          link('email_startup', 'next', 'wait_reply'),
          link('wait_reply', 'next', 'exit_goal'),
          link('wait_reply', 'timeout', 'email_fu'),
          link('email_fu', 'next', 'exit_end'),
        ],
      };

    case 'cold_reactivation':
      return {
        version: 1,
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            name: 'Disparo Manual em Lote',
            position: pos(0, 0),
            data: {
              trigger: { kind: 'manual_batch', mxFilter: 'all' },
              entryPolicy: 'after_exit',
            },
          },
          {
            id: 'cond_role',
            type: 'condition',
            name: 'Cargo é Decisor (Diretor/CTO/Sócio)?',
            position: pos(0, 1),
            data: {
              condition: {
                kind: 'lead_field',
                field: 'role_title',
                op: 'contains',
                value: 'diretor',
              },
            },
          },
          {
            id: 'tag_vip',
            type: 'update_lead',
            name: 'Tag: Decisor VIP',
            position: pos(-1, 2),
            data: { action: 'add_tag', key: 'tier', value: 'vip_decisor' },
          },
          {
            id: 'email_vip',
            type: 'send_email',
            name: 'Cold Email Executivo',
            position: pos(-1, 3),
            data: {
              subject: '{{first_name|Olá}}, pergunta rápida sobre prioridades na {{company|empresa}}',
              bodyText:
                '{Olá|Bom dia} {{first_name|}},\n\nConversamos recentemente com outros executivos do segmento da {{company|sua empresa}} sobre previsibilidade de vendas B2B para este trimestre.\n\nFaz sentido agendarmos 15 minutos para trocar uma ideia prática?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'email_std',
            type: 'send_email',
            name: 'Cold Email Indicação Interna',
            position: pos(1, 2),
            data: {
              subject: 'Quem cuida de aquisição B2B na {{company|empresa}}?',
              bodyText:
                '{Oi|Olá} {{first_name|tudo bem}},\n\nEstou tentando falar com a pessoa responsável por geração de demanda B2B na {{company|sua empresa}}.\n\nSeria você mesmo ou poderia me apontar o melhor contato?',
              isReplyInThread: false,
              plainTextOnly: true,
              preferredMxGroup: 'auto',
            },
          },
          {
            id: 'wait_1',
            type: 'wait',
            name: 'Esperar 4 dias',
            position: pos(0, 4),
            data: { mode: 'duration', duration: { amount: 4, unit: 'days' } },
          },
          {
            id: 'exit_end',
            type: 'exit',
            name: 'Fim da Reativação',
            position: pos(0, 5),
            data: { outcome: 'end' },
          },
        ],
        edges: [
          link('trigger', 'next', 'cond_role'),
          link('cond_role', 'yes', 'tag_vip'),
          link('tag_vip', 'next', 'email_vip'),
          link('email_vip', 'next', 'wait_1'),
          link('cond_role', 'no', 'email_std'),
          link('email_std', 'next', 'wait_1'),
          link('wait_1', 'next', 'exit_end'),
        ],
      };
  }
}
