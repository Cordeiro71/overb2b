import { analyzeInboundEmail } from '../email/bounce.js';
import { isOptOut, isRefusal, offersTime, ownText } from '../recovery/signals.js';
import {
  runRoutedAiCompletion,
  type AiCallContext,
  type AiEngineSource,
} from '../overroi/ai-router.js';

export type AiTriageCategory =
  | 'interested'
  | 'info_requested'
  | 'ooo'
  | 'not_interested'
  | 'unsubscribe'
  | 'bounce'
  | 'unclassified';

export interface TriageResult {
  category: AiTriageCategory;
  confidence: number;
  summary: string;
  suggestedReply: string | null;
  engine: AiEngineSource;
  model?: string | null;
  provider?: string | null;
  blocked?: boolean;
  blockReason?: string;
}

const VALID_CATEGORIES = new Set<AiTriageCategory>([
  'interested',
  'info_requested',
  'ooo',
  'not_interested',
  'unsubscribe',
  'bounce',
  'unclassified',
]);

function parseJsonLoose<T>(raw: string): T | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

// The Unibox does not have calendar availability, even when the provider returns a polished draft.
export function withoutUnverifiedTime(text: string): string {
  return offersTime(text)
    ? 'Obrigado pelo retorno! Qual dia e horário funcionam melhor para você?'
    : text;
}

export function heuristicTriage(subject: string, bodyText: string, fromEmail: string): TriageResult {
  const bounce = analyzeInboundEmail({ fromEmail, subject, bodyText });
  if (bounce.isBounce) {
    return {
      category: 'bounce',
      confidence: 0.98,
      summary: `Falha de entrega (${bounce.reason || 'bounce'}).`,
      suggestedReply: null,
      engine: 'heuristic',
    };
  }
  if (bounce.isOutOfOffice) {
    return {
      category: 'ooo',
      confidence: 0.95,
      summary: 'Resposta automática de ausência / férias.',
      suggestedReply: null,
      engine: 'heuristic',
    };
  }

  // Judge what the person wrote. The quoted original and its subject are our own words.
  const own = ownText(bodyText);
  const text = (own || subject).toLowerCase();

  // An opt-out blocks the address for good, so loose words such as "remover" or "LGPD" are not enough.
  if (isOptOut(own)) {
    return {
      category: 'unsubscribe',
      confidence: 0.94,
      summary: 'Lead pediu remoção da lista (opt-out imediato).',
      suggestedReply: null,
      engine: 'heuristic',
    };
  }

  if (
    isRefusal(own) ||
    /(?<!ainda não )(?<!ainda nao )(?:j[aá] temos fornecedor|already have a (?:vendor|supplier))/i.test(text)
  ) {
    return {
      category: 'not_interested',
      confidence: 0.88,
      summary: 'Lead informou que não tem interesse no momento.',
      suggestedReply: null,
      engine: 'heuristic',
    };
  }

  if (
    /(vamos conversar|me liga|pode ligar|marcar uma call|agendar|reunião|reuniao|tenho interesse|interessado|schedule|let's talk|sounds good|quais horários|quais horarios|me chama no whatsapp)/i.test(
      text,
    )
  ) {
    return {
      category: 'interested',
      confidence: 0.9,
      summary: 'Lead demonstrou interesse direto em avançar para conversa/reunião.',
      suggestedReply:
        'Obrigado pelo retorno! Que dia e horário funcionam melhor para uma conversa de 15 minutos?',
      engine: 'heuristic',
    };
  }

  if (
    /(mais informaç|mais informac|como funciona|qual o valor|preço|preco|apresentação|apresentacao|pode enviar|me explica|pricing|more details|deck)/i.test(
      text,
    )
  ) {
    return {
      category: 'info_requested',
      confidence: 0.85,
      summary: 'Lead pediu mais informações, valores ou apresentação.',
      suggestedReply:
        'Claro! Resumindo de forma direta: ajudamos empresas do seu segmento a estruturar um canal previsível de aquisição B2B sem depender apenas de mídia paga. Posso te enviar um resumo de 1 página ou fazer um bate-papo de 10 minutos para mostrar na prática — o que prefere?',
      engine: 'heuristic',
    };
  }

  return {
    category: 'unclassified',
    confidence: 0.55,
    summary: 'Resposta recebida — requer revisão rápida.',
    suggestedReply: null,
    engine: 'heuristic',
  };
}

/**
 * Classifies an inbound Unibox email via OverRoi ID AI Routing (Key Vault -> OpenRouter/provider
 * with credit accounting), falling back gracefully to deterministic PT-BR heuristics.
 */
export async function triageInboundEmail(input: {
  fromEmail: string;
  subject: string;
  bodyText: string;
  clientName?: string;
  context?: AiCallContext;
}): Promise<TriageResult> {
  const preCheck = analyzeInboundEmail({
    fromEmail: input.fromEmail,
    subject: input.subject,
    bodyText: input.bodyText,
  });
  if (preCheck.isBounce) {
    return {
      category: 'bounce',
      confidence: 0.99,
      summary: `Bounce detectado (${preCheck.reason || 'delivery failure'}).`,
      suggestedReply: null,
      engine: 'heuristic',
    };
  }

  const systemPrompt = [
    'Você é um especialista sênior em prospecção B2B analisando uma resposta de cold email.',
    'Responda APENAS com um objeto JSON válido contendo exatamente as chaves: category, confidence, summary, suggestedReply.',
    'category deve ser uma destas opções: interested, info_requested, ooo, not_interested, unsubscribe, bounce, unclassified.',
    'confidence deve ser um número entre 0 e 1.',
    'summary deve estar em português (máx. 140 caracteres).',
    'Sem acesso à agenda, nunca ofereça ou confirme horários. Pergunte pela disponibilidade. Se category for interested ou info_requested, escreva suggestedReply em português natural, curto e objetivo (texto puro, sem assinatura fictícia). Caso contrário retorne string vazia.',
  ].join('\n');

  const userPrompt = [
    input.clientName ? `Cliente remetente: ${input.clientName}` : '',
    `De: ${input.fromEmail}`,
    `Assunto: ${input.subject}`,
    `Corpo:\n${input.bodyText.slice(0, 3000)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const routed = await runRoutedAiCompletion({
    slot: 'fast',
    kind: 'triage',
    systemPrompt,
    userPrompt,
    jsonMode: true,
    temperature: 0.1,
    maxTokens: 450,
    context: input.context,
  });

  if (routed.blocked) {
    const fallback = heuristicTriage(input.subject, input.bodyText, input.fromEmail);
    return {
      ...fallback,
      blocked: true,
      blockReason: routed.blockReason,
    };
  }

  if (routed.ok && routed.text) {
    const parsed = parseJsonLoose<{
      category?: string;
      confidence?: number;
      summary?: unknown;
      suggestedReply?: unknown;
    }>(routed.text);
    // The model may answer with a list or an object where a text was asked.
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

    if (parsed && parsed.category && VALID_CATEGORIES.has(parsed.category as AiTriageCategory)) {
      return {
        category: parsed.category as AiTriageCategory,
        confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.82)),
        summary: (text(parsed.summary) || 'Classificado via roteamento de IA OverRoi ID').slice(0, 220),
        suggestedReply: text(parsed.suggestedReply) && ['interested','info_requested'].includes(parsed.category)
          ? withoutUnverifiedTime(text(parsed.suggestedReply)) : null,
        engine: routed.engine,
        model: routed.model,
        provider: routed.provider,
      };
    }
  }

  return heuristicTriage(input.subject, input.bodyText, input.fromEmail);
}

/**
 * Generates a contextual B2B reply draft in PT-BR via OverRoi ID AI Routing,
 * with PT-BR fallback if vault/env keys are not configured.
 */
export async function draftUniboxReply(input: {
  threadHistory: Array<{ direction: 'inbound' | 'outbound'; bodyText: string }>;
  leadName?: string | null;
  company?: string | null;
  instruction?: string;
  context?: AiCallContext;
}): Promise<{
  draft: string;
  engine: AiEngineSource;
  model?: string | null;
  provider?: string | null;
  blocked?: boolean;
  blockReason?: string;
}> {
  const transcript = input.threadHistory
    .slice(-6)
    .map((m) => `[${m.direction === 'outbound' ? 'NÓS' : 'LEAD'}]: ${m.bodyText.slice(0, 1200)}`)
    .join('\n\n');

  const systemPrompt =
    'Você é um especialista sênior em vendas consultivas B2B no Brasil. Escreva respostas curtas, humanas, diretas e em texto puro (plain-text) em português do Brasil. Sem bullet points excessivos, sem clichês robóticos e sem assinatura inventada. Não ofereça nem confirme horários. Pergunte pela disponibilidade. Termine com uma chamada simples para o próximo passo.';

  const userPrompt = [
    input.leadName ? `Nome do lead: ${input.leadName}` : '',
    input.company ? `Empresa do lead: ${input.company}` : '',
    input.instruction ? `Direcionamento extra do vendedor: ${input.instruction}` : '',
    '',
    'Histórico da conversa:',
    transcript,
  ]
    .filter(Boolean)
    .join('\n');

  const routed = await runRoutedAiCompletion({
    slot: 'copy',
    kind: 'draft',
    systemPrompt,
    userPrompt,
    jsonMode: false,
    temperature: 0.55,
    maxTokens: 600,
    context: input.context,
  });

  if (routed.blocked) {
    return {
      draft: '',
      engine: 'heuristic',
      blocked: true,
      blockReason: routed.blockReason,
    };
  }

  if (routed.ok && routed.text) {
    return {
      draft: withoutUnverifiedTime(routed.text),
      engine: routed.engine,
      model: routed.model,
      provider: routed.provider,
    };
  }

  const greeting = input.leadName ? `Olá ${input.leadName},` : 'Olá,';
  return {
    draft: `${greeting}\n\nObrigado pelo retorno! Faz total sentido conversarmos rapidamente para alinhar como podemos ajudar${input.company ? ` a ${input.company}` : ''}.\n\nQual seria um bom dia e horário para você?\n\nAbraço!`,
    engine: 'heuristic',
  };
}

/**
 * Generates a high-deliverability B2B cold email (subject + plain-text body with Spintax and {{variables}})
 * inside the Visual Flow Studio via OverRoi ID AI Routing (with PT-BR heuristic fallback).
 */
export async function generateColdEmailCopy(input: {
  offer: string;
  targetAudience?: string;
  stepKind: 'opening' | 'followup' | 'breakup';
  tone?: 'consultivo' | 'direto' | 'executivo';
  context?: AiCallContext;
}): Promise<{
  subject: string;
  bodyText: string;
  engine: AiEngineSource;
  model?: string | null;
  provider?: string | null;
  blocked?: boolean;
  blockReason?: string;
}> {
  const tone = input.tone || 'direto';

  const systemPrompt = [
    'Você é um copywriter sênior de Cold Email B2B no Brasil focado em altíssima entregabilidade.',
    'Regras obrigatórias: plain-text puro (sem HTML, sem links promocionais), sem palavras de spam, 60 a 110 palavras.',
    'Use variáveis {{first_name|tudo bem}} e {{company|sua empresa}} e pelo menos 2 blocos de Spintax natural como {Olá|Oi} ou {Dúvida rápida|Pergunta rápida}.',
    'Responda APENAS com um JSON válido contendo as chaves "subject" e "bodyText".',
  ].join('\n');

  const userPrompt = [
    `Oferta / Proposta de valor: ${input.offer}`,
    input.targetAudience ? `Público-alvo (ICP): ${input.targetAudience}` : '',
    `Tipo de e-mail: ${input.stepKind === 'opening' ? 'Primeiro contato (abertura)' : input.stepKind === 'followup' ? 'Follow-up curto na mesma thread' : 'Último toque (breakup elegante)'}`,
    `Tom: ${tone}`,
  ]
    .filter(Boolean)
    .join('\n');

  const routed = await runRoutedAiCompletion({
    slot: 'copy',
    kind: 'copywriter',
    systemPrompt,
    userPrompt,
    jsonMode: true,
    temperature: 0.7,
    maxTokens: 650,
    context: input.context,
  });

  if (routed.blocked) {
    return {
      subject: '',
      bodyText: '',
      engine: 'heuristic',
      blocked: true,
      blockReason: routed.blockReason,
    };
  }

  if (routed.ok && routed.text) {
    const parsed = parseJsonLoose<{ subject?: string; bodyText?: string }>(routed.text);
    if (parsed?.subject && parsed?.bodyText) {
      return {
        subject: parsed.subject.trim(),
        bodyText: parsed.bodyText.trim(),
        engine: routed.engine,
        model: routed.model,
        provider: routed.provider,
      };
    }
  }

  const offerSnippet = input.offer.trim() || 'estruturar uma operação previsível de aquisição B2B';

  if (input.stepKind === 'followup') {
    return {
      subject: '{Retomando|Subindo} meu e-mail anterior sobre {{company|sua operação}}',
      bodyText: `{Oi|Olá} {{first_name|}},\n\nPassando só para subir este e-mail caso tenha ficado perdido na caixa.\n\nA ideia de ${offerSnippet} faz sentido para o momento atual da {{company|sua empresa}}, ou prefere que eu envie um resumo rápido de 1 página por aqui?`,
      engine: 'heuristic',
    };
  }

  if (input.stepKind === 'breakup') {
    return {
      subject: 'Último contato por aqui — {{company|sua empresa}}',
      bodyText: `{{first_name|Olá}}, prometo que é meu último toque para não lotar sua caixa.\n\nSe ${offerSnippet} entrar na pauta da {{company|sua empresa}} nos próximos meses, é só responder este e-mail. Sucesso por aí!`,
      engine: 'heuristic',
    };
  }

  return {
    subject: '{Dúvida rápida|Pergunta rápida} sobre {{company|sua empresa}}',
    bodyText: `{Olá|Oi} {{first_name|tudo bem}},\n\nVi o momento da {{company|sua empresa}}${input.targetAudience ? ` no mercado de ${input.targetAudience}` : ''} e queria fazer uma pergunta direta.\n\nTemos ajudado empresas a ${offerSnippet} sem aumentar a equipe comercial.\n\n{Faz sentido trocarmos 10 minutos esta semana|Topa um bate-papo rápido de 10 minutos} para eu te mostrar como funciona na prática?`,
    engine: 'heuristic',
  };
}
