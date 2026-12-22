import {
  blockAddress,
  DeliveryError,
  decryptJson,
  query,
  registerBounce,
  withTransaction,
  type FailureKind,
  type MailboxCredentials,
} from '@overb2b/core';

/** The key that protects the passwords may have changed. That stops the mailbox, never the contacts. */
export async function mailboxCredentials(mailbox: { id: string; credentials_enc: string }) {
  try {
    return decryptJson<MailboxCredentials>(mailbox.credentials_enc);
  } catch {
    const message = 'Não foi possível ler a senha salva. Digite a senha da caixa de novo.';
    await query("update mailboxes set status='error',last_error=$2,updated_at=now() where id=$1", [
      mailbox.id,
      message,
    ]);
    throw new DeliveryError(message, 'credentials');
  }
}

const MAX_REFUSALS = 5;
// The mailbox reached a limit of its provider. The contact has nothing to do with it.
const QUOTA = /\b[45]\.4\.5\b|quota|(?:daily|hourly|sending|rate|user) (?:\w+ )?limit|limit exceeded|too many (?:messages|recipients)/i;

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
    // Same lock order as the reservation and IMAP: the mailbox first.
    if (input.mailboxId) await tx.query('select id from mailboxes where id=$1 for update', [input.mailboxId]);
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
    const quota = failure === 'rejected' && QUOTA.test(message);
    if (failure && input.mailboxId)
      await tx.query(
        `update mailboxes set last_error=$2,send_retry_at=now()+$4*interval '1 minute',status=case when $3::boolean then 'error' else status end,updated_at=now()
         where id=$1`,
        [
          input.mailboxId,
          (failure === 'credentials'
            ? 'Senha ou acesso recusado. Atualize as credenciais. '
            : failure === 'rejected'
              ? 'O provedor recusou um envio. '
              : 'Falha de conexão no envio. ') + message,
          failure === 'credentials',
          quota ? 240 : failure === 'rejected' ? 10 : 30,
        ],
      );
    const counts = (failure === 'rejected' && !quota) || failure === null;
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
