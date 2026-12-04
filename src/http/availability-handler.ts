// HTTP edge for GET /api/availability: turns outcomes into status codes and log lines.
// Kept outside src/functions so it can be tested without the Azure Functions runtime.

import { AuthError } from '../auth/auth';
import type { Authenticate } from '../auth/auth';
import type { AvailabilityResult } from '../app/get-availability';

export type LogFn = (level: 'info' | 'warn' | 'error', event: Record<string, unknown>) => void;

export type HttpResult = {
  status: number;
  jsonBody: unknown;
  headers?: Record<string, string>;
};

export type AvailabilityHandlerDeps = {
  authenticate: Authenticate;
  getAvailability: (bearerToken: string) => Promise<AvailabilityResult>;
  log: LogFn;
};

export async function handleGetAvailability(
  authorizationHeader: string | null | undefined,
  deps: AvailabilityHandlerDeps,
): Promise<HttpResult> {
  const startedAt = Date.now();
  try {
    const user = await deps.authenticate(authorizationHeader);
    const result = await deps.getAvailability(user.token);
    const durationMs = Date.now() - startedAt;

    if (result.loanUnavailable) {
      deps.log('warn', { event: 'availability.degraded', userId: user.userId, reason: result.reason, durationMs });
    } else {
      deps.log('info', { event: 'availability.ok', userId: user.userId, durationMs });
    }
    return { status: 200, jsonBody: { availability: result.availability } };
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof AuthError) {
      deps.log('warn', { event: 'auth.rejected', status: error.status, reason: error.reason, durationMs });
      return {
        status: error.status,
        jsonBody: { error: { code: error.code, message: error.message } },
        ...(error.status === 401 ? { headers: { 'WWW-Authenticate': 'Bearer' } } : {}),
      };
    }
    deps.log('error', {
      event: 'availability.failed',
      durationMs,
      errorName: error instanceof Error ? error.name : 'NonError',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return {
      status: 500,
      jsonBody: { error: { code: 'internal_error', message: 'Could not get availability.' } },
    };
  }
}
