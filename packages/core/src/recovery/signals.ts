export const salesZone = 'America/Sao_Paulo';
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: salesZone });
export function salesDay(date: Date): string {
  return localDay.format(date);
}

// The pilot uses Brazilian business dates. Derive relative dates from the original
// message, never from the day the historical mailbox happens to be imported.
export function messageDate(text: string, original: Date): Date | null {
  const base = new Date(salesDay(original) + 'T12:00:00Z');
  // "Atendemos 24/7" is not July 24.
  const raw = fold(text).replace(/(?<!\b(?:dia|em|ate) )\b24\/7\b(?!\/)/g, ' ');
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
const QUOTE = /^(?:\s*>|Em .{0,250}escreveu:|On .{0,250}wrote:|De:\s|From:\s|--\s*$|[-_]{4,})/im;
export function ownText(body: string) {
  const own = body.split(QUOTE)[0].trim();
  if (own || !/^\s*>/m.test(body)) return own;
  // Some people answer below the quote.
  return body
    .split('\n')
    .filter((line) => !/^\s*>|^(?:Em|On) .{0,250}(?:escreveu|wrote):\s*$/i.test(line))
    .join('\n')
    .split(QUOTE)[0]
    .trim();
}

// Loose words are not enough, because an opt-out blocks the address for good. Each form names what must stop.
const LIST = '(?:e-?mails?|contatos?|enderecos?|cadastros?|nomes?|dados|lista|base|mailing)';
const OPT_OUT = new RegExp(
  '\\b(?:' +
    [
      'descadastr\\w*',
      '(?:me|nos) (?:remov|exclu)(?:a|am|e|em|er|ir)',
      '(?:me|nos) retir(?:e|em|a|ar)',
      '(?:me|nos) tir(?:e|em|a|ar) d.{0,25}' + LIST,
      '(?:remov(?:a|am|er)|exclu(?:a|am|ir)|retir(?:e|em|ar)|tir(?:e|em|ar))[ -]?(?:me|nos)',
      '(?:remov(?:a|am|er)|exclu(?:a|am|ir)|retir(?:e|em|ar)|tir(?:e|em|ar)) (?:o |a |os |as )?(?:meus?|minha|nossos?|nossa|estes?|esses?|este|esse) .{0,20}' +
        LIST,
      '(?:remov(?:a|am|er)|exclu(?:a|am|ir)|retir(?:e|em|ar)) (?:(?:meu|nosso) )?(?:contato |e-?mail )?d(?:a|essa|esta|e sua) (?:sua )?(?:lista|base|mailing)',
      'sair d(?:a|essa|esta|e sua) (?:sua )?(?:lista|base|mailing)',
      'cancel(?:e|em|ar) (?:a |o )?(?:minha|meu|nossa|nosso) (?:inscri|cadastr|recebiment)\\w*',
      'par(?:e|em) de (?:me |nos )?(?:enviar|mandar)',
      'parar de (?:me|nos) (?:enviar|mandar)',
      'nao (?:me |nos )?(?:envi|mand)(?:e|em) (?:mais\\b|(?:nenhum |outros? |novos? )?(?:e-?mails?|mensage(?:m|ns)|propagandas?|nada)\\b)',
      'nao (?:me|nos) (?:envi|mand)(?:e|em)(?=\\s*(?:[.!,\\n]|$))',
      'nao (?:me |nos )?(?:entre|entrem) (?:mais )?em contato(?! (?:com (?!a gente|nossa|esta)|hoje|agora|por ))',
      'nao (?:quero|queremos|desejo|desejamos|gostaria de) (?:mais )?receber(?! (?:a |o |uma? )?(?:proposta|orcamento|cotacao|ligac))',
      'unsubscribe',
      'remove me',
      'stop emailing',
    ].join('|') +
    ')(?![\\w-])',
);
// Whoever answers with a single word is asking to leave.
const ONE_WORD =
  /^(?:sair|remover|remova|parar|pare|stop|cancelar|cancele|descadastrar|descadastre|excluir|unsubscribe)$/;

export function isOptOut(body: string) {
  const own = fold(ownText(body));
  if (ONE_WORD.test((own.split('\n')[0] || '').replace(/[\s.!"']+/g, ' ').trim())) return true;
  // Footer links in a commercial email are not a request from its sender.
  const text = own
    .replace(/https?:\/\/\S+/g, '')
    .replace(
      /^.*(?:clique aqui|clique para|para (?:se )?descadastr|click (?:here|to)|to unsubscribe|unsubscribe here).*$/gm,
      '',
    );
  return OPT_OUT.test(text);
}

const REFUSAL =
  /\b(?:sem interesse|nao (?:tenho|temos|ha|vejo|existe) (?:mais |nenhum |nenhuma |muito |qualquer )?(?:interesse|necessidade|demanda)|nao (?:estou|estamos|sou|somos|tenho) (?:mais )?interessad\w*|nao (?:quero|queremos|desejo|desejamos)(?: mais)?(?: (?:nada|contratar|comprar|seguir|continuar|prosseguir|participar|isso)\b|\s*(?:[,.!\n]|$))|nao faz sentido|not interested|no thanks|ja resolv\w*|ja contratamos|nao vamos seguir)/;
const REQUEST =
  /\b(?:me (?:lig|cham|mand|envi|pass|procur)\w*|pode(?:m|ria)? (?:me )?(?:enviar|mandar|ligar)|envie|mande|fale comigo)\b/;

export function isRefusal(body: string) {
  if (isOptOut(body)) return true;
  const own = fold(ownText(body));
  if (REFUSAL.test(own)) return true;
  // "Não precisamos de nota fiscal, pode enviar" is an order.
  return /\bnao precis(?:o|amos)\b/.test(own) && !REQUEST.test(own);
}

/** Nobody checked the calendar. A draft may ask for a day, never offer one. */
export function offersTime(text: string): boolean {
  return (
    /\b(?:[01]?\d|2[0-3])(?:h(?:[0-5]\d)?|:[0-5]\d|\s*(?:horas|am|pm))\b/i.test(text) ||
    /(?:que tal|ligo|ligar|falar|falamos|conversar|conversamos|marcar|marcamos|agendar|reuniao|reunião|encontro|livre|disponível)[^.?!\n]{0,40}(?<!\p{L})(?:hoje|amanhã|amanha|segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo|meio-dia)(?!\p{L})/iu.test(
      text,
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
