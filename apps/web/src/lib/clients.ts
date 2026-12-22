import { withTransaction } from '@overb2b/core';

/** Contacts, campaigns and conversations hang from the client. Only an empty one is really deleted. */
export function removeClient(organizationId: string, id: string) {
  return withTransaction(async (tx) => {
    const found = await tx.query('select id from clients where id=$1 and organization_id=$2 for update', [
      id,
      organizationId,
    ]);
    if (!found.rowCount) return null;
    const {
      rows: [{ used }],
    } = await tx.query(
      `select ${[
        'leads',
        'threads',
        'campaigns',
        'automations',
        'mailboxes',
        'mailbox_orders',
        'companies',
        'suppression_list',
        'commercial_profiles',
      ]
        .map((table) => `exists(select 1 from ${table} where client_id=$1)`)
        .join(' or ')} used`,
      [id],
    );
    if (!used) {
      await tx.query('delete from clients where id=$1', [id]);
      return { deleted: true };
    }
    await tx.query("update clients set status='archived',updated_at=now() where id=$1", [id]);
    await tx.query("update campaigns set status='paused',updated_at=now() where client_id=$1 and status='active'", [
      id,
    ]);
    await tx.query(
      "update automations set status='paused',updated_at=now() where client_id=$1 and status='active'",
      [id],
    );
    return { archived: true };
  });
}
