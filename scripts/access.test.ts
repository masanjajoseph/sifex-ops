import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCall, canOpen } from '../lib/access';

const driver = { id: 'test', roles: ['RIDER'], permissions: ['driver.view', 'driver.update'] };
const params = new URLSearchParams();
test('driver grants do not include dispatch or other operations', () => {
  assert.ok(canOpen(driver, '/driver', params));
  assert.ok(canCall(driver, '/api/driver', 'PATCH', params));
  assert.ok(!canOpen(driver, '/workspace/delivery', params));
  for (const area of ['delivery-tasks', 'riders', 'documents', 'queues', 'escalations', 'sla', 'billing']) {
    assert.ok(!canCall(driver, '/api/' + area, 'GET', params), area);
  }
});
test('read-only and revoked access', () => {
  const reader = { ...driver, permissions: ['driver.view', 'documents.view'] };
  assert.ok(canCall(reader, '/api/driver', 'GET', params));
  assert.ok(!canCall(reader, '/api/driver', 'PATCH', params));
  assert.ok(canCall(reader, '/api/documents', 'GET', params));
  assert.ok(!canCall(reader, '/api/documents', 'POST', params));
  assert.ok(!canOpen({ ...reader, permissions: [] }, '/driver', params));
});
test('assignment requires a dispatch grant', () => {
  for (const area of ['deliveries', 'riders']) {
    assert.ok(!canCall(driver, '/api/' + area, 'POST', params));
    assert.ok(canCall({ ...driver, permissions: ['delivery.assign'] }, '/api/' + area, 'POST', params));
  }
});
