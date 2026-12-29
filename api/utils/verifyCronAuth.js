/**
 * Shared utility for timing-safe cron job authentication.
 * Prevents timing attacks on CRON_SECRET comparisons.
 */

import crypto from 'crypto';

/**
 * Verify that a request is an authorized cron invocation.
 * Requires a timing-safe Bearer token matching CRON_SECRET.
 *
 * Security notes:
 * - Never trust `x-vercel-cron: 1` alone (external callers can spoof headers).
 *   Vercel automatically attaches `Authorization: Bearer <CRON_SECRET>` to
 *   scheduled cron invocations whenever CRON_SECRET is configured in Vercel.
 * - Fails closed when CRON_SECRET is unset so misconfigured deployments never
 *   expose fleet-wide cron jobs publicly.
 *
 * @param {import('http').IncomingMessage} req
 * @returns {{ authorized: boolean }}
 */
export function verifyCronAuth(req) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('🚨 CRON_SECRET not configured — rejecting cron request (fail-closed).');
    return { authorized: false };
  }

  const authHeader = req.headers?.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { authorized: false };
  }

  const providedToken = authHeader.slice(7); // strip "Bearer "

  // Use timing-safe comparison to prevent timing attacks
  const providedBuf = Buffer.from(providedToken);
  const expectedBuf = Buffer.from(cronSecret);

  if (providedBuf.length !== expectedBuf.length) {
    return { authorized: false };
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { authorized: false };
  }

  return { authorized: true };
}
