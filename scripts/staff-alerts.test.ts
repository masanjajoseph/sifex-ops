import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma, StaffRequest } from '@prisma/client';
import { createAlerts } from '../lib/staff-alerts';
import { isPushService } from '../lib/staff-push';

test('push subscriptions accept only HTTPS push providers', () => {
  assert(isPushService('https://fcm.googleapis.com/fcm/send/example'));
  assert(isPushService('https://updates.push.services.mozilla.com/wpush/v2/example'));
  for (const address of [
    'https://example.com/',
    'http://fcm.googleapis.com/test',
    'https://fcm.googleapis.com.example.com/send',
    'https://web.push.apple.com:8080/path',
  ])
    assert(!isPushService(address));
});
test('notifications follow the individual supervisor, stage permission and applicant boundaries', async () => {
  for (const [status, kind, target, scope] of [
    ['SUPERVISOR', 'LEAVE', 'lead', 'hr'],
    ['HR', 'LEAVE', 'hr', 'hr'],
    ['FINANCE', 'LOAN', 'finance', 'finance'],
    ['EXECUTIVE', 'SALARY_ADVANCE', 'director', 'finance'],
    ['ACCOUNTANT', 'PETTY_CASH', 'ac', 'finance'],
    ['READY', 'PAYMENT', 'ac', 'finance'],
    ['DISBURSED', 'LOAN', 'self', 'staff'],
    ['APPROVED', 'LEAVE', 'self', 'staff'],
    ['REJECTED', 'PETTY_CASH', 'self', 'staff'],
  ]) {
    const grants: Record<string, string[]> = {
      'hr.supervise': ['lead', 'other', 'self'],
      'hr.leave': ['hr', 'lead', 'self'],
      'finance.review': ['finance', 'self'],
      'finance.authorize': ['director', 'self'],
      'finance.sign': ['ac', 'director', 'self'],
      'finance.pay': ['ac', 'director', 'self'],
    };
    let data: { userId: string; deepLink: string; message: string }[] = [];
    const tx = {
      user: {
        findMany: async ({ where }: any) =>
          (where.id
            ? [where.id]
            : grants[where.userRoles.some.role.rolePermissions.some.permission.code]
          ).map((id: string) => ({ id })),
      },
      notification: {
        updateMany: async () => {},
        createMany: async (args: any) => {
          data = args.data;
        },
      },
    } as unknown as Prisma.TransactionClient;
    await createAlerts(tx, {
      id: 'sample',
      owner: 'self',
      status,
      kind,
      purpose: 'confidential',
      history: [
        { action: 'SUBMIT', details: { supervisorId: 'lead' } },
        { action: 'SUPERVISE', actor: 'lead' },
        { action: 'AUTHORIZE', actor: 'director' },
      ],
    } as unknown as StaffRequest);
    assert.deepEqual(
      data.map((d) => d.userId),
      [target]
    );
    assert.equal(data[0].deepLink, '/workspace/' + scope + '?request=sample');
    assert(!data[0].message.includes('confidential'));
  }
});
