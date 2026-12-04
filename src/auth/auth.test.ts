import { beforeAll, describe, it, expect } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { AuthError, createAuthenticator, requireRole } from './auth';
import type { Authenticate, AuthUser } from './auth';

const issuer = 'https://tenant.example.auth0.com/';
const audience = 'https://deviceloan.api';
const rolesClaim = `${audience}/roles`;

let privateKey: CryptoKey;
let authenticate: Authenticate;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  authenticate = createAuthenticator({ issuer, audience }, createLocalJWKSet({ keys: [jwk] }));
});

type TokenOptions = {
  roles?: unknown;
  sub?: string | null;
  iss?: string;
  aud?: string;
  exp?: number | string;
  key?: CryptoKey;
};

async function sign(options: TokenOptions = {}): Promise<string> {
  const jwt = new SignJWT(options.roles === undefined ? { [rolesClaim]: ['student'] } : { [rolesClaim]: options.roles })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(options.iss ?? issuer)
    .setAudience(options.aud ?? audience)
    .setIssuedAt()
    .setExpirationTime(options.exp ?? '1h');
  if (options.sub !== null) jwt.setSubject(options.sub ?? 'auth0|user-1');
  return jwt.sign(options.key ?? privateKey);
}

async function rejection(header: string | undefined): Promise<AuthError> {
  try {
    await authenticate(header);
  } catch (error) {
    expect(error).toBeInstanceOf(AuthError);
    return error as AuthError;
  }
  throw new Error('Expected authenticate to reject, but it resolved');
}

describe('authenticate', () => {
  it('should return the user id, roles and token for a valid token', async () => {
    const token = await sign({ roles: ['staff'], sub: 'auth0|staff-1' });
    const user = await authenticate(`Bearer ${token}`);
    expect(user).toEqual({ userId: 'auth0|staff-1', roles: ['staff'], token });
  });

  it('should accept a lower-case "bearer" scheme', async () => {
    const user = await authenticate(`bearer ${await sign()}`);
    expect(user.roles).toEqual(['student']);
  });

  it('should ignore unknown roles and non-array role claims', async () => {
    expect((await authenticate(`Bearer ${await sign({ roles: ['student', 'admin'] })}`)).roles).toEqual(['student']);
    expect((await authenticate(`Bearer ${await sign({ roles: 'staff' })}`)).roles).toEqual([]);
  });

  it.each([
    ['no Authorization header', undefined],
    ['an empty header', ''],
    ['a non-bearer scheme', 'Basic dXNlcjpwYXNz'],
    ['a bearer header with no token', 'Bearer '],
  ])('should answer 401 for %s', async (_label, header) => {
    const error = await rejection(header);
    expect(error.status).toBe(401);
    expect(error.reason).toBe('missing_token');
  });

  it('should answer 401 for a token that is not a JWT', async () => {
    const error = await rejection('Bearer not-a-jwt');
    expect(error.status).toBe(401);
  });

  it('should answer 401 for the wrong audience', async () => {
    const error = await rejection(`Bearer ${await sign({ aud: 'https://other.api' })}`);
    expect(error.status).toBe(401);
    expect(error.reason).toBe('ERR_JWT_CLAIM_VALIDATION_FAILED');
  });

  it('should answer 401 for the wrong issuer', async () => {
    const error = await rejection(`Bearer ${await sign({ iss: 'https://evil.example.com/' })}`);
    expect(error.status).toBe(401);
  });

  it('should answer 401 for an expired token', async () => {
    const error = await rejection(`Bearer ${await sign({ exp: Math.floor(Date.now() / 1000) - 60 })}`);
    expect(error.status).toBe(401);
    expect(error.reason).toBe('ERR_JWT_EXPIRED');
  });

  it('should answer 401 for a token signed with a different key', async () => {
    const other = await generateKeyPair('RS256');
    const error = await rejection(`Bearer ${await sign({ key: other.privateKey as CryptoKey })}`);
    expect(error.status).toBe(401);
  });

  it('should answer 401 for a token with no subject', async () => {
    const error = await rejection(`Bearer ${await sign({ sub: null })}`);
    expect(error.status).toBe(401);
    expect(error.reason).toBe('missing_sub');
  });

  it('should never put the token in the error message', async () => {
    const token = await sign({ aud: 'https://other.api' });
    const error = await rejection(`Bearer ${token}`);
    expect(error.message).not.toContain(token);
  });
});

describe('requireRole', () => {
  const user = (roles: AuthUser['roles']): AuthUser => ({ userId: 'u', roles, token: 't' });

  it('should pass when the user holds an allowed role', () => {
    expect(() => requireRole(user(['staff']), 'staff')).not.toThrow();
    expect(() => requireRole(user(['student']), 'student', 'staff')).not.toThrow();
  });

  it('should answer 403 when the user holds none of the allowed roles', () => {
    try {
      requireRole(user(['student']), 'staff');
      throw new Error('Expected requireRole to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AuthError);
      expect((error as AuthError).status).toBe(403);
      expect((error as AuthError).code).toBe('forbidden');
    }
  });

  it('should answer 403 for a user with no roles', () => {
    expect(() => requireRole(user([]), 'student', 'staff')).toThrow(AuthError);
  });
});
