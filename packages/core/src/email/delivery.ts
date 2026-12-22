import { UNKNOWN_USER } from './bounce.js';

/**
 * recipient   the address does not exist
 * rejected    the provider refused this message (policy, quota, content)
 * credentials the mailbox could not sign in
 * connection  nothing was handed over, try later
 * uncertain   the message was handed over and the acknowledgement never came
 */
export type FailureKind = 'recipient' | 'rejected' | 'credentials' | 'connection' | 'uncertain';

export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly kind: FailureKind,
  ) {
    super(message);
    this.name = 'DeliveryError';
  }
}

export function classifyFailure(error: unknown, handedOver: boolean): FailureKind {
  const e = error as {
    code?: string;
    command?: string;
    responseCode?: number;
    response?: string;
    message?: string;
  };
  const code = Number(e?.responseCode) || 0;
  if (e?.code === 'EAUTH') return code >= 400 && code < 500 ? 'connection' : 'credentials';
  // Refused before the recipient was even mentioned. The problem is the sender.
  if (code >= 500 && e?.command === 'MAIL FROM') return 'rejected';
  // Any numbered answer is a definite refusal, even after the content was transferred.
  if (code >= 500)
    return UNKNOWN_USER.test(`${e.response || ''} ${e.message || ''}`) ? 'recipient' : 'rejected';
  if (code >= 400) return 'connection';
  return handedOver ? 'uncertain' : 'connection';
}

/**
 * Tells whether the content left this process, which decides if a lost answer is safe to retry.
 * Nodemailer reports each command only through its logger.
 */
export function watchHandover() {
  const silent = () => {};
  const state = { handedOver: false };
  const debug = (entry: { tnx?: string }, ...parts: unknown[]) => {
    if (entry?.tnx === 'client' && parts.some((p) => /^DATA\b/.test(String(p)))) state.handedOver = true;
  };
  return {
    state,
    options: {
      logger: { level: silent, trace: silent, debug, info: silent, warn: silent, error: silent, fatal: silent } as never,
      transactionLog: true,
    },
  };
}
