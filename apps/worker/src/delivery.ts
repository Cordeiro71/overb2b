import { registerBounce, query, withTransaction } from '@overb2b/core';
import { blockAddress } from './inbound.js';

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

const UNKNOWN_USER =
  /\b5\.1\.(?:1|2|3|6|10)\b|user unknown|unknown user|no such (?:user|recipient|mailbox)|does not exist|address not found|recipient not found|invalid recipient|mailbox not found|inexistente|não encontrad/i;

export function classifyFailure(error: unknown, handedOver: boolean): FailureKind {
  const e = error as { code?: string; responseCode?: number; response?: string; message?: string };
  const code = Number(e?.responseCode) || 0;
  if (e?.code === 'EAUTH') return code >= 400 && code < 500 ? 'connection' : 'credentials';
  // Any numbered answer is a definite refusal, even after the content was transferred.
  if (code >= 500)
    return UNKNOWN_USER.test(`${e.response || ''} ${e.message || ''}`) ? 'recipient' : 'rejected';
  if (code >= 400) return 'connection';
  return handedOver ? 'uncertain' : 'connection';
}

const MAX_REFUSALS = 5;

/** Decides what a failed attempt means. Only an unconfirmed delivery keeps its reservation. */
export async function settleFailure(input: {
  error: unknown;
  key?: string;
  kind: 'campaign' | 'flow';
  id: string;
  mailboxId?: string;
  organizationId: string;
  clientId: string;
  email: string;
}): Promise<void> {
  const message = (input.error instanceof Error ? input.error.message : String(input.error)).slice(
    0,
    400,
  );
  const table = input.kind === 'campaign' ? 'campaign_leads' : 'automation_runs';
  const due = input.kind === 'campaign' ? 'next_send_at' : 'next_run_at';
  const open = input.kind === 'campaign' ? "('queued','in_progress')" : "('active','waiting')";
  // A reservation plus a local failure (database, process) also leaves the delivery unconfirmed.
  const failure: FailureKind | null =
    input.error instanceof DeliveryError ? input.error.kind : input.key ? 'uncertain' : null;

  await withTransaction(async (tx) => {
    if (failure === 'uncertain') {
      await tx.query(
        'update outreach_dispatches set uncertain_at=now(),error=$2 where action_key=$1 and sent_at is null',
        [input.key, message],
      );
      await tx.query(
        `update ${table} set locked_at=null,locked_by=null,${due}=now()+interval '1 day',updated_at=now(),
           last_error='Envio sem confirmação. Confira em Envio.' where id=$1`,
        [input.id],
      );
      return;
    }
    if (input.key)
      await tx.query('delete from outreach_dispatches where action_key=$1 and sent_at is null', [
        input.key,
      ]);

    if (failure === 'recipient' && input.mailboxId) {
      await blockAddress(tx, input.organizationId, input.clientId, input.email.toLowerCase(), true);
      await registerBounce(tx, { ...input, mailboxId: input.mailboxId });
      await tx.query(`update ${table} set locked_at=null,locked_by=null,last_error=$2 where id=$1`, [
        input.id,
        'Endereço inexistente. ' + message,
      ]);
      return;
    }
    if (failure && input.mailboxId)
      await tx.query(
        `update mailboxes set last_error=$2,status=case when $3::boolean then 'error' else status end,updated_at=now()
         where id=$1`,
        [
          input.mailboxId,
          (failure === 'credentials'
            ? 'Senha ou acesso recusado. Atualize as credenciais. '
            : failure === 'rejected'
              ? 'O provedor recusou um envio. '
              : 'Falha de conexão no envio. ') + message,
          failure === 'credentials',
        ],
      );
    const counts = failure === 'rejected' || failure === null;
    await tx.query(
      `update ${table} set locked_at=null,locked_by=null,last_error=$2,updated_at=now(),
         ${due}=now()+interval '30 minutes',send_failures=send_failures+$3,
         status=case when status in ${open} and send_failures+$3>=${MAX_REFUSALS}
           then '${input.kind === 'campaign' ? 'paused' : 'failed'}' else status end
       where id=$1`,
      [input.id, message, counts ? 1 : 0],
    );
  });
}

/** A process that died between the reservation and the confirmation leaves the delivery unconfirmed. */
export async function releaseAbandoned(): Promise<void> {
  await query(
    `update outreach_dispatches set uncertain_at=now(),error='O envio foi interrompido antes da confirmação.'
     where sent_at is null and uncertain_at is null and created_at<now()-interval '10 minutes'`,
  );
}
