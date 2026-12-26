import type { FirstBox, FirstSteps } from './first-steps-types';
import { mailboxPlanNotice, type MailboxPlan } from './mailbox-plan';

export function firstPlanNotice(plan: MailboxPlan | null, existing: boolean) {
  // Reaching the connection quota doesn't prevent using an existing mailbox.
  const slots = plan?.usage?.mailboxes;
  if (
    existing &&
    plan?.state === 'active' &&
    slots &&
    Number.isFinite(slots.used) &&
    (slots.limit === null || (Number.isFinite(slots.limit) && slots.limit > 0))
  )
    return null;
  return mailboxPlanNotice(plan);
}

export function selectedBox(data: FirstSteps, selected?: string) {
  if (data.member || !data.clientId) return;
  const id = selected || data.draft?.mailboxId;
  if (id) return data.boxes.find((b) => b.id === id);
  return data.boxes.find((b) => b.verified) || data.boxes[0];
}

export function matchingTest(data: FirstSteps, box?: FirstBox) {
  const { draft, test } = data;
  if (
    !data.member &&
    box &&
    draft &&
    test &&
    test.mailboxId === box.id &&
    draft.mailboxId === box.id &&
    test.revision === draft.revision &&
    test.campaignId === draft.campaignId
  )
    return test;
}

export function validateMessage(subject: string, body: string) {
  if (!subject.trim()) return { field: 'subject', message: 'Escreva o assunto.' } as const;
  if (subject.length > 200 || /[\r\n]/.test(subject))
    return { field: 'subject', message: 'Use até 200 caracteres em uma linha.' } as const;
  if (!body.trim()) return { field: 'body', message: 'Escreva a mensagem.' } as const;
  if (body.length > 10_000)
    return { field: 'body', message: 'Use até 10.000 caracteres na mensagem.' } as const;
}

// This is the entire request. The server resolves the address from the verified session.
export function testRequest(data: FirstSteps, box: FirstBox | undefined, attempt: string, now: number) {
  if (
    !data.clientId ||
    !data.email ||
    data.member ||
    !box?.verified ||
    !data.draft ||
    !data.boxes.some((b) => b.id === box.id && b.verified) ||
    data.draft.mailboxId !== box.id ||
    data.test?.state === 'sending' ||
    (data.retryAt && Date.parse(data.retryAt) > now)
  )
    return;
  return {
    action: 'send',
    clientId: data.clientId,
    campaignId: data.draft.campaignId,
    revision: data.draft.revision,
    mailboxId: box.id,
    attempt,
  } as const;
}
