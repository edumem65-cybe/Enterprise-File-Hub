import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionDto } from './session-routes.ts';
import type { SessionRecord } from '../app/ports.ts';

const record: SessionRecord = {
  id: 's-1', userId: 'u-1', tokenHash: 'SECRET-HASH', csrfSecret: 'SECRET-CSRF',
  createdAt: 100, lastSeenAt: 200, expiresAt: 300, revokedAt: null,
  ipAddress: '10.0.0.5', userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceLabel: 'Windows',
};

test('session view never includes the token hash or the CSRF secret', () => {
  const view = JSON.stringify(sessionDto(record, 's-1'));
  assert.equal(view.includes('SECRET-HASH'), false);
  assert.equal(view.includes('SECRET-CSRF'), false);
  assert.equal(view.includes('Mozilla'), false); // raw user agent is not shown, only the device label
});

test('session view marks the current session and keeps the device description', () => {
  assert.equal(sessionDto(record, 's-1').current, true);
  assert.equal(sessionDto(record, 'other').current, false);
  assert.equal(sessionDto(record, 's-1').deviceLabel, 'Windows');
  assert.equal(sessionDto(record, 's-1').ipAddress, '10.0.0.5');
});
