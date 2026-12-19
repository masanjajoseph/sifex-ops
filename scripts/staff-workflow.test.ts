import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCall, canOpen } from '../lib/access';
import { transition, financePermissions, type Entry } from '../lib/staff-workflow';

const owner = 'applicant';
const history: Entry[] = [
  { action: 'AUTHORIZE', actor: 'director', name: 'Director', at: '', image: '', note: '' },
];
test('personal settings and the staff portal are separate from administration', () => {
  const actor = { id: owner, roles: [], permissions: ['settings.update', 'settings.view'] };
  const params = new URLSearchParams();
  for (const page of ['staff', 'profile']) assert.ok(canOpen(actor, '/workspace/' + page, params));
  for (const page of ['settings', 'hr', 'finance']) assert.ok(!canOpen(actor, '/workspace/' + page, params));
  assert.ok(!canCall(actor, '/api/settings/seal', 'PUT', params));
  assert.ok(canCall({ ...actor, roles: ['ADMIN'] }, '/api/settings/seal', 'PUT', params));
});
test('HR decides only other employees’ leave', () => {
  const row = { owner, status: 'HR' as const };
  assert.equal(transition(row, owner, ['hr.leave']), undefined);
  assert.equal(transition(row, 'hr', ['hr.view']), undefined);
  assert.deepEqual(transition(row, 'hr', ['hr.leave'])?.actions, ['APPROVE', 'REJECT']);
});
test('applicant cannot approve own payments even with all finance permissions', () => {
  for (const status of ['FINANCE', 'EXECUTIVE', 'ACCOUNTANT', 'READY'] as const)
    assert.equal(transition({ owner, status }, owner, financePermissions), undefined);
});
test('director cannot countersign or record the payment they authorized', () => {
  for (const status of ['ACCOUNTANT', 'READY'] as const)
    assert.equal(transition({ owner, status, history }, 'director', financePermissions), undefined);
  assert.equal(
    transition({ owner, status: 'ACCOUNTANT', history }, 'accountant', ['finance.sign'])?.next,
    'READY'
  );
  assert.equal(
    transition({ owner, status: 'READY', history }, 'accountant', ['finance.pay'])?.next,
    'DISBURSED'
  );
});
test('only applicant confirms receipt and only once', () => {
  const row = { owner, status: 'DISBURSED' as const };
  assert.equal(transition(row, 'accountant', financePermissions), undefined);
  assert.deepEqual(transition(row, owner, []), { next: 'RECEIVED', actions: ['RECEIVE'] });
  assert.equal(transition({ ...row, status: 'RECEIVED' }, owner, []), undefined);
});

test('leave is routed to the assigned supervisor before an independent HR signature', () => {
  const submission: Entry = {
    actor: owner,
    name: 'Staff',
    action: 'SUBMIT',
    at: '',
    note: '',
    image: '',
    details: { supervisorId: 'lead' },
  };
  const row = { owner, status: 'SUPERVISOR' as const, history: [submission] };
  assert.ok(
    canOpen({ id: 'lead', roles: [], permissions: ['hr.supervise'] }, '/workspace/hr', new URLSearchParams())
  );
  assert.equal(transition(row, 'other', ['hr.supervise']), undefined);
  assert.equal(transition(row, 'lead', ['hr.leave']), undefined);
  assert.equal(transition(row, 'lead', ['hr.supervise'])?.next, 'HR');
  const review = {
    ...row,
    status: 'HR' as const,
    history: [submission, { ...submission, action: 'SUPERVISE' as const, actor: 'lead' }],
  };
  assert.equal(transition(review, 'lead', ['hr.leave']), undefined);
  assert.equal(transition(review, 'hr', ['hr.leave'])?.next, 'APPROVED');
});
