/**
 * Bounce & Out-of-Office (OOO) Detector
 * Protects domain reputation by catching hard bounces early and stopping sequences accurately.
 */

import { isOptOut, ownText } from '../recovery/signals.js';

export interface BounceAnalysis {
  isBounce: boolean;
  isHardBounce: boolean;
  isOutOfOffice: boolean;
  failedRecipient: string | null;
  /** A 'delayed' notice is not a failure: the provider is still trying. */
  reason: 'hard_bounce' | 'soft_bounce' | 'delayed' | 'out_of_office' | null;
}

const BOUNCE_SENDERS = [
  'mailer-daemon',
  'postmaster',
  'mail-daemon',
  'delivery subsystem',
  'mail delivery',
];

// The address does not exist. Policy, quota and content refusals say nothing about the person.
export const UNKNOWN_USER =
  /\b5\.1\.(?:1|2|3|6|10)\b|user unknown|unknown user|no such (?:user|recipient|mailbox)|does not exist|address not found|recipient not found|invalid recipient|mailbox not found|domain name not found|recipient address rejected: (?:access denied|undeliverable)|inexistente|não encontrad/i;
const NOT_THE_ADDRESS =
  /\b[45]\.(?:2|3|7)\.\d+\b|mailbox (?:is )?full|quota exceeded|over ?quota|caixa postal cheia/i;
const DELAYED =
  /^Action:\s*delayed/im;
const DELAYED_SUBJECT =
  /\((?:delay|delayed|atraso)\)|delayed mail|delivery delayed|warning: could not send|entrega (?:adiada|atrasada)/i;

// The subject an automatic answer gives itself. "Re: resposta automática no WhatsApp" is a conversation about it.
const AUTOMATIC_SUBJECT =
  /^\s*(?:(?:re|res|enc|fwd?):\s*)?\[?(?:resposta autom[aá]tica|automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office|aus[eê]ncia|fora do escrit[oó]rio|f[eé]rias\b)/i;
const ABSENCE =
  /(?:esta é uma|this is an) (?:resposta|mensagem|automat)\w*|resposta autom[aá]tica|automatic reply|\bestou (?:de|em) f[eé]rias|\bestarei (?:ausente|fora|de f[eé]rias|em f[eé]rias)|\bestou (?:ausente|fora do escrit)|aus[eê]ncia tempor[aá]ria|out of (?:the )?office|away from (?:my )?desk|\bon vacation/i;

export function analyzeInboundEmail(input: {
  fromEmail: string;
  subject: string;
  bodyText: string;
  headers?: Record<string, string | undefined>;
  /** The machine-readable part of a delivery report (message/delivery-status). */
  report?: string;
}): BounceAnalysis {
  const fromLower = input.fromEmail.toLowerCase();
  const combined = `${input.subject}\n${input.bodyText}`;

  // Only a delivery agent can report a bounce. People write "550 funcionários" and "450 reais".
  const isReport =
    BOUNCE_SENDERS.some((s) => fromLower.includes(s)) ||
    /report-type="?delivery-status/i.test(input.headers?.['content-type'] || '') ||
    Boolean(input.headers?.['x-failed-recipients']) ||
    /^Final-Recipient:\s*rfc822;/im.test(input.report || '') ||
    // In a live message the headers decide. Anyone can type this line to block somebody else.
    (!input.headers && /^Final-Recipient:\s*rfc822;/im.test(input.bodyText));

  if (isReport) {
    const machine = `${input.report || ''}\n${input.bodyText}`;
    const status = machine.match(/^Status:\s*([245]\.\d+\.\d+)/im)?.[1];
    const delayed =
      DELAYED.test(machine) || Boolean(status?.startsWith('4.')) || (!status && DELAYED_SUBJECT.test(input.subject));
    // The code of the report wins. The text may quote our own message.
    const hard =
      !delayed &&
      (status && /^5\.1\.(?:1|2|3|6|10)$/.test(status)
        ? true
        : status && /^5\.[237]\./.test(status)
          ? false
          : !NOT_THE_ADDRESS.test(combined) && UNKNOWN_USER.test(`${combined}\n${input.report || ''}`));
    const recipientMatch =
      input.headers?.['x-failed-recipients']?.match(/([^\s<>,]+@[^\s<>,]+)/) ||
      machine.match(/Final-Recipient:\s*rfc822;\s*([^\s<>]+)/i) ||
      machine.match(/Original-Recipient:\s*rfc822;\s*([^\s<>]+)/i) ||
      combined.match(/(?:to|para)\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);

    return {
      isBounce: true,
      isHardBounce: hard,
      isOutOfOffice: false,
      failedRecipient: recipientMatch?.[1]?.toLowerCase() ?? null,
      reason: delayed ? 'delayed' : hard ? 'hard_bounce' : 'soft_bounce',
    };
  }

  const autoSubmitted = input.headers?.['auto-submitted']?.toLowerCase();
  const isAutoHeader = Boolean(autoSubmitted && autoSubmitted !== 'no');
  // Only what this person wrote counts. The quote below it is ours.
  const own = ownText(input.bodyText);
  const matchesOoo =
    AUTOMATIC_SUBJECT.test(input.subject) ||
    (ABSENCE.test(own) && !isOptOut(own) && !/(?<!n[aã]o )(?:tenho|temos) interesse/i.test(own));

  if (isAutoHeader || matchesOoo) {
    return {
      isBounce: false,
      isHardBounce: false,
      isOutOfOffice: true,
      failedRecipient: null,
      reason: 'out_of_office',
    };
  }

  return {
    isBounce: false,
    isHardBounce: false,
    isOutOfOffice: false,
    failedRecipient: null,
    reason: null,
  };
}
