import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from './util.ts';

test('rate limiter allows the budget per window, then refuses until the window resets', () => {
  const limiter = new RateLimiter(3, 60_000);
  const t0 = 1_000_000;
  assert.equal(limiter.allow('ip-a', t0), true);
  assert.equal(limiter.allow('ip-a', t0 + 1), true);
  assert.equal(limiter.allow('ip-a', t0 + 2), true);
  assert.equal(limiter.allow('ip-a', t0 + 3), false); // fourth request in the same minute
  assert.equal(limiter.allow('ip-a', t0 + 59_999), false);
  assert.equal(limiter.allow('ip-a', t0 + 60_000), true); // a new window starts
});

test('each client address has its own budget', () => {
  const limiter = new RateLimiter(1, 60_000);
  const t0 = 2_000_000;
  assert.equal(limiter.allow('api:10.0.0.1', t0), true);
  assert.equal(limiter.allow('api:10.0.0.1', t0 + 1), false);
  assert.equal(limiter.allow('api:10.0.0.2', t0 + 1), true);
});
