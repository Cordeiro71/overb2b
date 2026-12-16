export const salesZone = 'America/Sao_Paulo';
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: salesZone });
export function salesDay(date: Date): string {
  return localDay.format(date);
}

// The pilot uses Brazilian business dates. Derive relative dates from the original
// message, never from the day the historical mailbox happens to be imported.
export function messageDate(text: string, original: Date): Date | null {
  const base = new Date(salesDay(original) + 'T12:00:00Z');
  const raw = fold(text);
  const absolute = raw.match(/\b(\d{1,2})[/.\-](\d{1,2})(?:[/.\-](\d{4}|\d{2}))?\b/);
  if (absolute) {
    const [, d, m, y] = absolute;
    const year = y ? Number(y) + (y.length === 2 ? 2000 : 0) : base.getUTCFullYear();
    const result = new Date(Date.UTC(year, +m - 1, +d, 12));
    if (!y && result < base) result.setUTCFullYear(year + 1);
    if (result.getUTCDate() !== +d || result.getUTCMonth() !== +m - 1 || result < base) return null;
    return result;
  }
  const relative = raw.match(/\bdaqui (?:a )?(\d+|um|uma) (dia|semana|mes)(?:s|es)?\b/);
  if (relative) {
    const amount = Number(relative[1]) || 1;
    if (relative[2] === 'mes') base.setUTCMonth(base.getUTCMonth() + amount);
    else base.setUTCDate(base.getUTCDate() + amount * (relative[2] === 'semana' ? 7 : 1));
    return Number.isFinite(base.getTime()) ? base : null;
  }
  const next = raw.match(/\b(?:proxim[ao] |na |no )(segunda|terca|quarta|quinta|sexta|sabado|domingo)\b/);
  const offset = next
    ? (['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'].indexOf(next[1]) -
        base.getUTCDay() +
        7) %
        7 || 7
    : /\bdepois de amanha\b/.test(raw)
      ? 2
      : /\bamanha\b/.test(raw)
        ? 1
        : 0;
  if (!offset) return null;
  base.setUTCDate(base.getUTCDate() + offset);
  return base;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
export function ownText(body: string) {
  return body
    .split(/^(?:\s*>|Em .{0,250}escreveu:|On .{0,250}wrote:|De:\s|From:\s|--\s*$|[-_]{4,})/im)[0]
    .trim();
}
export function isOptOut(body: string) {
  // Footer links in a commercial email are not a request from its sender.
  const text = fold(ownText(body))
    .replace(/https?:\/\/\S+/g, '')
    .replace(
      /^.*(?:clique aqui|clique para|para (?:se )?descadastr|click (?:here|to)|to unsubscribe|unsubscribe here).*$/gm,
      '',
    );
  return /\b(descadastr\w*|me remov\w*|remov(?:a|er|am) (?:me|meu|o meu|este|nosso|o nosso|esse)|retir(?:e|ar) (?:me|meu|o meu)|pare de (?:enviar|mandar)|nao (?:me )?(?:envie|mande|entre em contato)|nao quero (?:mais )?receber|unsubscribe|remove me|stop emailing)\b/.test(
    text,
  );
}

export function isRefusal(body: string) {
  return (
    isOptOut(body) ||
    /\b(sem interesse|nao (?:tenho|temos|quero|estamos interessados|precisamos)|nao ha interesse|nao faz sentido|not interested|ja resolv\w*|ja contratamos|nao vamos seguir)\b/.test(
      fold(ownText(body)),
    )
  );
}

export type Reason = 'proposal' | 'interest' | 'return' | 'absence' | 'check' | 'commitment';
export function inferReason(
  body: string,
  at: Date,
  category: string,
  automatic: boolean,
): { reason: Reason; due: Date } | null {
  const raw = fold(ownText(body));
  if (isRefusal(body) || ['unsubscribe', 'bounce', 'not_interested'].includes(category)) return null;
  const absent =
    automatic ||
    category === 'ooo' ||
    /ferias|fora do escritorio|ausente|out of office|resposta automatica/.test(raw);
  const callback =
    /\b(retom\w*|retorn(?:e|ar|o (?:na|em|amanha))|me cham\w*|me lig\w*|fale comigo|volte a falar|pode ligar|entro em contato|procure novamente|volto)\b/.test(
      raw,
    );
  if (absent || callback) {
    const returnClause = absent
      ? raw.match(/\b(?:volto|retorno|retornarei|de volta|ate|back on)\b(.+)$/m)
      : null;
    const due = messageDate(returnClause?.[1] || raw, at);
    if (due) return { reason: absent ? 'absence' : 'return', due };
    if (absent) return null;
    return { reason: 'check', due: at };
  }
  if (
    /\b(obrigad[oa]|agradeco|recebi|recebemos)\b/.test(raw) &&
    !raw.includes('?') &&
    !/\b(envie|mande|pode|preciso)\b/.test(raw)
  )
    return null;
  if (
    /\b(proposta|orcamento|cotacao|precos?|valores|tabela de precos)\b/.test(raw) &&
    (/\b(pod\w*|envi\w*|mand\w*|quero|precis\w*|solicit\w*|aguard\w*|gostaria|favor|qual|quanto|interesse|consegu\w*)\b/.test(
      raw,
    ) ||
      raw.includes('?'))
  )
    return { reason: 'proposal', due: at };
  if (
    ['interested', 'info_requested'].includes(category) ||
    /\b(tenho interesse|vamos (?:conversar|marcar|agendar)|pode (?:enviar|mandar)|mais (?:informacoes|detalhes)|como funciona|quais horarios|quanto custa|qual o valor|agendar|faz sentido sim)\b/.test(
      raw,
    )
  )
    return { reason: 'interest', due: at };
  return null;
}
