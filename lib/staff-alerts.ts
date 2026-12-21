import type { Prisma, StaffRequest } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { kinds, stages, nextPermission, transition, type RecordView, type Entry } from './staff-workflow';

// Reuse the write policy for recipient selection, including conflicts of interest.
export async function createAlerts(tx: Prisma.TransactionClient, row: StaffRequest) {
  const status = row.status as RecordView['status'];
  const permission = nextPermission(status);
  const mine = !permission || permission === 'owner';
  const history = row.history as unknown as Entry[];
  const scope = mine ? 'staff' : row.kind === 'LEAVE' ? 'hr' : 'finance';
  await tx.notification.updateMany({
    where: { entityType: 'StaffRequest', entityId: row.id, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  // Keep grants valid through commit so concurrent revocations see the new alert.
  const recipients = mine
    ? await tx.user.findMany({
        where: { status: 'ACTIVE', deletedAt: null, id: row.owner },
        select: { id: true },
      })
    : await tx.$queryRaw<{ id: string }[]>`
        SELECT ur.user_id::text AS id FROM user_roles ur
        JOIN role_permissions rp ON rp.role_id=ur.role_id
        JOIN permissions p ON p.id=rp.permission_id
        JOIN users u ON u.id=ur.user_id
        WHERE p.code=${permission} AND u.status='ACTIVE' AND u.deleted_at IS NULL
        FOR SHARE OF ur,rp,p
      `;
  const users = [...new Map(recipients.map((u) => [u.id, u])).values()];
  const alerts = users
    .filter((u) => mine || transition({ status, owner: row.owner, history }, u.id, [permission!]))
    .map((u) => ({
      id: randomUUID(),
      userId: u.id,
      title: kinds[row.kind as keyof typeof kinds] + ' · ' + stages[status],
      message: mine
        ? status === 'DISBURSED'
          ? 'Confirm receipt after payment.'
          : 'View the decision on your request.'
        : 'Open request #' + row.id.slice(0, 8).toUpperCase() + ' to review and sign.',
      type: 'STAFF_REQUEST',
      metadata: mine ? {} : { requiredPermission: permission! },
      category: 'WORKFLOW',
      entityType: 'StaffRequest',
      entityId: row.id,
      deepLink: '/workspace/' + scope + '?request=' + row.id,
    }));
  if (alerts.length) await tx.notification.createMany({ data: alerts });
  return alerts.map((a) => a.id);
}
