import { beforeAll, describe, it, expect } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { createAuthenticator } from '../auth/auth';
import type { Authenticate } from '../auth/auth';
import { handleGetAvailability } from './availability-handler';
import type { AvailabilityHandlerDeps } from './availability-handler';
import type { AvailabilityResult } from '../app/get-availability';

const issuer = 'https://tenant.example.auth0.com/';
const audience = 'https://deviceloan.api';

let authenticate: Authenticate;
let tokenFor: (roles: string[]) => Promise<string>;

// Real JWT verification against a local key, so these tests cover the 401 path end to end.
beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256', use: 'sig' };
  authenticate = createAuthenticator({ issuer, audience }, createLocalJWKSet({ keys: [jwk] }));
  tokenFor = (roles) =>
    new SignJWT({ [`${audience}/roles`]: roles })
      .setProtectedHeader({ alg: 'RS256', kid: 'k' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('auth0|user-1')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(pair.privateKey);
});

type Logged = { level: string; event: Record<string, unknown> };

function setup(result: AvailabilityResult | Error) {
  const logs: Logged[] = [];
  const tokensSeen: string[] = [];
  const deps: AvailabilityHandlerDeps = {
    authenticate,
    getAvailability: async (token) => {
      tokensSeen.push(token);
      if (result instanceof Error) throw result;
      return result;
    },
    log: (level, event) => logs.push({ level, event }),
  };
  return { deps, logs, tokensSeen };
}

const ok: AvailabilityResult = { availability: { 'dm-001': 3 }, loanUnavailable: false };

describe('handleGetAvailability', () => {
  it('should answer 401 with a Bearer challenge when there is no token', async () => {
    const { deps, logs, tokensSeen } = setup(ok);
    const response = await handleGetAvailability(undefined, deps);
    expect(response.status).toBe(401);
    expect(response.headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
    expect(tokensSeen).toEqual([]); // Loan was never asked
    expect(logs).toHaveLength(1);
    expect(logs[0].event).toMatchObject({ event: 'auth.rejected', status: 401, reason: 'missing_token' });
  });

  it('should answer 401 for an invalid token', async () => {
    const { deps } = setup(ok);
    const response = await handleGetAvailability('Bearer garbage', deps);
    expect(response.status).toBe(401);
  });

  it.each([['student'], ['staff']])('should answer 200 for a %s', async (role) => {
    const { deps, logs } = setup(ok);
    const response = await handleGetAvailability(`Bearer ${await tokenFor([role])}`, deps);
    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({ availability: { 'dm-001': 3 } });
    expect(logs[0]).toMatchObject({ level: 'info', event: { event: 'availability.ok', userId: 'auth0|user-1' } });
  });

  it('should forward the caller token to the availability service', async () => {
    const { deps, tokensSeen } = setup(ok);
    const token = await tokenFor(['student']);
    await handleGetAvailability(`Bearer ${token}`, deps);
    expect(tokensSeen).toEqual([token]);
  });

  it('should answer 200 with unknown counts and a warning when Loan is unavailable', async () => {
    const { deps, logs } = setup({
      availability: { 'dm-001': null },
      loanUnavailable: true,
      reason: 'Loan Service timed out after 2000 ms',
    });
    const response = await handleGetAvailability(`Bearer ${await tokenFor(['student'])}`, deps);
    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({ availability: { 'dm-001': null } });
    expect(logs[0]).toMatchObject({ level: 'warn', event: { event: 'availability.degraded' } });
  });

  it('should answer 500 with a safe message for an unexpected failure', async () => {
    const { deps, logs } = setup(new Error('secret connection string leaked'));
    const response = await handleGetAvailability(`Bearer ${await tokenFor(['student'])}`, deps);
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.jsonBody)).not.toContain('secret');
    expect(logs[0]).toMatchObject({ level: 'error', event: { event: 'availability.failed' } });
  });

  it('should never write the token to the logs', async () => {
    const { deps, logs } = setup(ok);
    const token = await tokenFor(['student']);
    await handleGetAvailability(`Bearer ${token}`, deps);
    await handleGetAvailability(`Bearer ${token}x`, deps); // bad signature
    expect(JSON.stringify(logs)).not.toContain(token);
  });
});
