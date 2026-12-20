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
  const users = await tx.user.findMany({
    where: {
      status: 'ACTIVE',
      deletedAt: null,
      ...(mine
        ? { id: row.owner }
        : {
            userRoles: {
              some: { role: { rolePermissions: { some: { permission: { code: permission } } } } },
            },
          }),
    },
    select: { id: true },
  });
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
      category: 'WORKFLOW',
      entityType: 'StaffRequest',
      entityId: row.id,
      deepLink: '/workspace/' + scope + '?request=' + row.id,
    }));
  if (alerts.length) await tx.notification.createMany({ data: alerts });
  return alerts.map((a) => a.id);
}
