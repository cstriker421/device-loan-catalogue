// Composition root AKA the only place that decides which adapters the app uses
// Cosmos settings come from env vars, so each env
// (dev on machine, test in Azure) can point at its own db

import { CosmosDeviceModelRepo } from '../infra/cosmos-device-model-repo';
import type { DeviceModelRepo } from '../domain/device-model-repo';
import { listDeviceModels } from '../app/list-device-models';
import { getAvailability } from '../app/get-availability';
import type { AvailabilityResult, LoanClient } from '../app/get-availability';
import { createAuthenticator } from '../auth/auth';
import { createCachedJwks } from '../auth/jwks';
import type { Authenticate } from '../auth/auth';

// Reads a required setting when it is needed (not at import time)
// The error names the var but never echoes any val
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`${name} must be set to a non-empty value.`);
  }
  return value.trim();
}

let deviceModelRepo: DeviceModelRepo | undefined;

/** Lazy singleton (built on first use then reused for every later call) */
export function getDeviceModelRepo(): DeviceModelRepo {
  if (!deviceModelRepo) {
    const endpoint = requireEnv('COSMOS_ENDPOINT');
    const database = requireEnv('COSMOS_DATABASE_ID');
    const container = requireEnv('COSMOS_CONTAINER_ID');

    deviceModelRepo = new CosmosDeviceModelRepo({
      endpoint,
      database,
      container,
      key: process.env.COSMOS_KEY?.trim() || undefined, // unset in Azure: managed identity is used
    });

    // One line saying which db this instance talks to (never logs the key)
    console.info(
      JSON.stringify({
        event: 'repo.created',
        cosmosHost: new URL(endpoint).host,
        database,
        container,
      }),
    );
  }
  return deviceModelRepo;
}

let authenticator: Authenticate | undefined;

/**
 * Checks Auth0 tokens against the tenant's public keys (JWKS), so there is no secret to hold.
 * AUTH0_DOMAIN is the bare tenant host, e.g. dev-xxxx.us.auth0.com. AUTH0_AUDIENCE is the API identifier.
 */
export function getAuthenticator(): Authenticate {
  if (!authenticator) {
    const domain = requireEnv('AUTH0_DOMAIN');
    if (domain.includes('/')) {
      throw new Error('AUTH0_DOMAIN must be a bare host name without https:// or a path.');
    }
    authenticator = createAuthenticator(
      { issuer: `https://${domain}/`, audience: requireEnv('AUTH0_AUDIENCE') },
      createCachedJwks(`https://${domain}/.well-known/jwks.json`),
    );
  }
  return authenticator;
}

// Stand-in until the HTTP client for the Loan Service exists: every call fails,
// so availability honestly reports "unknown" through the fallback path.
const unconfiguredLoanClient: LoanClient = {
  getAvailability: async () => {
    throw new Error('Loan Service client is not configured');
  },
};

const LOAN_TIMEOUT_MS = 2000;

export function getAvailabilityService(): (bearerToken: string) => Promise<AvailabilityResult> {
  return (bearerToken) =>
    getAvailability(
      {
        listModels: () => listDeviceModels({ repo: getDeviceModelRepo() }),
        loanClient: unconfiguredLoanClient,
        timeoutMs: LOAN_TIMEOUT_MS,
      },
      bearerToken,
    );
}
