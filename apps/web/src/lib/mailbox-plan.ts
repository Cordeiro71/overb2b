export type MailboxPlan = {
  state: 'active' | 'none' | 'unlinked' | 'unavailable';
  url: string;
  usage: { mailboxes: { used: number; limit: number | null } };
};

/** O limite conta todas as caixas da organização, mesmo com um cliente selecionado. */
export function mailboxPlanNotice(plan?: MailboxPlan | null): string | null {
  const slots = plan?.usage?.mailboxes;
  if (plan?.state === 'unlinked') return 'Vincule a conta ao OverRoi ID em Organização para usar o seu plano.';
  if (plan?.state === 'none' || (plan?.state === 'active' && slots?.limit === 0))
    return 'Seu plano precisa incluir caixas de e-mail para conectar uma e fazer o teste.';
  if (plan?.state !== 'active' || !slots || !Number.isFinite(slots.used)
      || (slots.limit !== null && !Number.isFinite(slots.limit)))
    return 'Não conseguimos conferir seu plano agora. Tente novamente.';
  if (slots.limit !== null && slots.used >= slots.limit)
    return 'Todas as caixas do plano estão em uso. Para conectar outra, confira os planos.';
  return null;
}
