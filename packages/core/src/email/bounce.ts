/**
 * Bounce & Out-of-Office (OOO) Detector
 * Protects domain reputation by catching hard bounces early and stopping sequences accurately.
 */

export interface BounceAnalysis {
  isBounce: boolean;
  isHardBounce: boolean;
  isOutOfOffice: boolean;
  failedRecipient: string | null;
  reason: string | null;
}

const BOUNCE_SENDERS = [
  'mailer-daemon',
  'postmaster',
  'mail-daemon',
  'delivery subsystem',
  'mail delivery',
];

const HARD_BOUNCE_PATTERNS = [
  /\b550[\s-]/i,
  /\b551[\s-]/i,
  /\b552[\s-]/i,
  /\b553[\s-]/i,
  /\b554[\s-]/i,
  /\b5\.1\.1\b/i,
  /\b5\.1\.2\b/i,
  /address not found/i,
  /user unknown/i,
  /no such user/i,
  /mailbox unavailable/i,
  /recipient address rejected/i,
  /does not exist/i,
  /undeliverable/i,
  /delivery status notification \(failure\)/i,
  /endereço não encontrado/i,
  /conta de e-mail inexistente/i,
];

const SOFT_BOUNCE_PATTERNS = [
  /\b421[\s-]/i,
  /\b450[\s-]/i,
  /\b451[\s-]/i,
  /\b452[\s-]/i,
  /mailbox full/i,
  /quota exceeded/i,
  /temporarily deferred/i,
  /caixa postal cheia/i,
];

// A full mailbox exists. It must never enter the permanent suppression list.
const FULL_MAILBOX = /mailbox (?:is )?full|quota exceeded|over ?quota|caixa postal cheia|\b[45]\.2\.2\b/i;

const OOO_PATTERNS = [
  /out of (the )?office/i,
  /automatic reply/i,
  /auto-?reply/i,
  /resposta autom[aá]tica/i,
  /aus[eê]ncia tempor[aá]ria/i,
  /estou de f[eé]rias/i,
  /em f[eé]rias/i,
  /estarei ausente/i,
  /fora do escrit[oó]rio/i,
  /away from (my )?desk/i,
  /on vacation/i,
];

export function analyzeInboundEmail(input: {
  fromEmail: string;
  subject: string;
  bodyText: string;
  headers?: Record<string, string | undefined>;
}): BounceAnalysis {
  const fromLower = input.fromEmail.toLowerCase();
  const combined = `${input.subject}\n${input.bodyText}`;

  // Only a delivery agent can report a bounce. People write "550 funcionários" and "450 reais".
  const isReport =
    BOUNCE_SENDERS.some((s) => fromLower.includes(s)) ||
    /report-type="?delivery-status/i.test(input.headers?.['content-type'] || '') ||
    Boolean(input.headers?.['x-failed-recipients']) ||
    /^Final-Recipient:\s*rfc822;/im.test(input.bodyText);

  if (isReport) {
    const full = FULL_MAILBOX.test(combined);
    const matchesHard = !full && HARD_BOUNCE_PATTERNS.some((rx) => rx.test(combined));
    const matchesSoft = full || SOFT_BOUNCE_PATTERNS.some((rx) => rx.test(combined));
    const recipientMatch =
      input.headers?.['x-failed-recipients']?.match(/([^\s<>,]+@[^\s<>,]+)/) ||
      combined.match(/Final-Recipient:\s*rfc822;\s*([^\s<>]+)/i) ||
      combined.match(/Original-Recipient:\s*rfc822;\s*([^\s<>]+)/i) ||
      combined.match(/(?:to|para)\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);

    return {
      isBounce: true,
      isHardBounce: matchesHard || !matchesSoft,
      isOutOfOffice: false,
      failedRecipient: recipientMatch?.[1]?.toLowerCase() ?? null,
      reason: matchesHard || !matchesSoft ? 'hard_bounce' : 'soft_bounce',
    };
  }

  const autoSubmitted = input.headers?.['auto-submitted']?.toLowerCase();
  const isAutoHeader = Boolean(autoSubmitted && autoSubmitted !== 'no');
  const matchesOoo = OOO_PATTERNS.some((rx) => rx.test(combined));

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
