import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { verifyCronAuth } from './verifyCronAuth.js';

describe('verifyCronAuth', () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    process.env.CRON_SECRET = 'super-secret-cron-token-123';
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalSecret;
    }
  });

  it('fails closed when CRON_SECRET is not configured', () => {
    delete process.env.CRON_SECRET;
    expect(verifyCronAuth({ headers: {} })).toEqual({ authorized: false });
    expect(verifyCronAuth({ headers: { 'x-vercel-cron': '1' } })).toEqual({ authorized: false });
  });

  it('rejects spoofable x-vercel-cron header without Bearer CRON_SECRET', () => {
    expect(verifyCronAuth({ headers: { 'x-vercel-cron': '1' } })).toEqual({ authorized: false });
  });

  it('rejects missing or malformed Authorization header', () => {
    expect(verifyCronAuth({ headers: {} })).toEqual({ authorized: false });
    expect(verifyCronAuth({ headers: { authorization: 'Basic abc' } })).toEqual({ authorized: false });
  });

  it('rejects wrong Bearer token', () => {
    expect(verifyCronAuth({ headers: { authorization: 'Bearer wrong-token' } })).toEqual({ authorized: false });
    expect(verifyCronAuth({ headers: { authorization: 'Bearer super-secret-cron-token-124' } })).toEqual({ authorized: false });
  });

  it('accepts matching Bearer CRON_SECRET', () => {
    expect(
      verifyCronAuth({ headers: { authorization: 'Bearer super-secret-cron-token-123' } })
    ).toEqual({ authorized: true });
  });
});
