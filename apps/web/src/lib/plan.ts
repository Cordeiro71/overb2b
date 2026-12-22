import {
  getOverRoiConfig,
  mailboxSlots,
  organizationPlan,
  query,
  withTransaction,
  type OrganizationPlan,
  type PlanLimit,
} from '@overb2b/core';
import type { PoolClient } from 'pg';
import { HttpError } from './auth';

const things: Record<PlanLimit, [one: string, many: string]> = {
  mailboxes: ['caixa de e-mail', 'caixas de e-mail'],
  domains: ['domínio', 'domínios'],
  validations: ['validação por mês', 'validações por mês'],
  users: ['usuário', 'usuários'],
};

export const plansUrl = () =>
  getOverRoiConfig().idUrl + '/planos?produto=' + getOverRoiConfig().productSlug;

const number = (n: number) => n.toLocaleString('pt-BR');

function closed(plan: OrganizationPlan) {
  if (plan.state === 'unlinked')
    return new HttpError('Vincule a conta ao OverRoi ID em Organização para usar o seu plano.', 402);
  if (plan.state === 'unavailable')
    return new HttpError(
      'Não foi possível consultar o seu plano agora. Tente de novo em instantes.',
      503,
    );
  return null;
}

/** Refuses when `used` plus `wanted` passes the limit of the plan. The plan is read again before refusing. */
export async function requireRoom(
  organizationId: string,
  what: PlanLimit,
  used: () => Promise<number>,
  wanted = 1,
): Promise<OrganizationPlan> {
  let plan = await organizationPlan(organizationId);
  const total = (await used()) + wanted;
  const over = () => {
    const limit = plan.limits[what];
    return limit !== null && total > limit;
  };
  // Somebody may have just bought a bigger plan.
  if (over()) plan = await organizationPlan(organizationId, 'fresh');
  if (!over()) return plan;
  const limit = plan.limits[what]!;
  throw (
    closed(plan) ??
    new HttpError(
      limit
        ? `Seu plano inclui ${number(limit)} ${things[what][limit === 1 ? 0 : 1]}. Para ter mais, mude de plano em Organização.`
        : `Seu plano não inclui ${things[what][1]}. Veja os planos em Organização.`,
      402,
    )
  );
}

export const countUsers = async (organizationId: string) =>
  (
    await query<{ n: number }>(
      `select ((select count(*) from users where organization_id=$1 and is_active)
         + (select count(*) from organization_invites where organization_id=$1 and accepted_at is null and expires_at>now()))::int n`,
      [organizationId],
    )
  ).rows[0].n;
/** Registering a domain is paid per year. The ones the customer brings are free. */
export const countDomains = async (organizationId: string) =>
  (
    await query<{ n: number }>(
      `select count(*)::int n from mail_domains where organization_id=$1 and source='bought' and status<>'failed'
         and created_at>now()-interval '1 year'`,
      [organizationId],
    )
  ).rows[0].n;

/**
 * Runs the count and the insert one at a time for each organization, so parallel requests never pass the limit.
 * The count reads what is already committed, and the lock is only released with the commit.
 */
export const withOrganizationLock = <T>(organizationId: string, work: (tx: PoolClient) => Promise<T>) =>
  withTransaction(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext('overb2b:plan'),hashtext($1))", [organizationId]);
    return work(tx);
  });

export const requireMailbox = (organizationId: string, wanted = 1) =>
  requireRoom(organizationId, 'mailboxes', () => mailboxSlots(organizationId), wanted);
export const requireUser = (organizationId: string) =>
  requireRoom(organizationId, 'users', () => countUsers(organizationId));

/** Takes up to `wanted` checks from the quota of the current cycle. */
export async function reserveValidations(organizationId: string, wanted: number) {
  let plan = await organizationPlan(organizationId);
  const take = async () => {
    const { rows } = await query<{ granted: number }>(
      `with o as (
         select id, case when validation_period=$3::timestamptz then validation_used else 0 end used
         from organizations where id=$1 for update
       )
       update organizations set validation_period=$3::timestamptz,
         validation_used=o.used+least($2::int, greatest(0, coalesce($4::int,2000000000)-o.used))
       from o where organizations.id=o.id
       returning least($2::int, greatest(0, coalesce($4::int,2000000000)-o.used)) granted`,
      [organizationId, wanted, plan.period, plan.limits.validations],
    );
    return rows[0]?.granted ?? 0;
  };
  let granted = await take();
  if (!granted) {
    plan = await organizationPlan(organizationId, 'fresh');
    granted = await take();
  }
  if (granted) return granted;
  throw (
    closed(plan) ??
    new HttpError(
      plan.limits.validations
        ? `As ${number(plan.limits.validations)} validações deste ciclo já foram usadas. Para ter mais, mude de plano em Organização.`
        : 'Seu plano não inclui a validação de e-mails. Veja os planos em Organização.',
      402,
    )
  );
}

/** Gives back the checks the service did not answer. */
export async function returnValidations(organizationId: string, count: number) {
  if (count > 0)
    await query('update organizations set validation_used=greatest(0,validation_used-$2) where id=$1', [
      organizationId,
      count,
    ]);
}

/** What the customer sees about the plan. */
export async function planSummary(organizationId: string) {
  const plan = await organizationPlan(organizationId);
  const [mailboxes, users, domains, { rows }] = await Promise.all([
    mailboxSlots(organizationId),
    countUsers(organizationId),
    countDomains(organizationId),
    query<{ used: number }>(
      'select case when validation_period=$2::timestamptz then validation_used else 0 end used from organizations where id=$1',
      [organizationId, plan.period],
    ),
  ]);
  return {
    state: plan.state,
    name: plan.name,
    url: plansUrl(),
    usage: {
      mailboxes: { used: mailboxes, limit: plan.limits.mailboxes },
      validations: { used: rows[0]?.used ?? 0, limit: plan.limits.validations },
      users: { used: users, limit: plan.limits.users },
      domains: { used: domains, limit: plan.limits.domains },
    },
  };
}

/** For every page. Uses the last answer and checks again in the background, so no screen waits for it. */
export async function planState(organizationId: string): Promise<OrganizationPlan['state']> {
  const { rows } = await query<{ state: OrganizationPlan['state'] | null; stale: boolean }>(
    `select plan_snapshot->>'state' state, coalesce(plan_checked_at<now()-interval '5 minutes',true) stale
     from organizations where id=$1`,
    [organizationId],
  );
  if (!rows[0]?.state) return (await organizationPlan(organizationId)).state;
  if (rows[0].stale) void organizationPlan(organizationId, 'fresh').catch(() => {});
  return rows[0].state;
}
