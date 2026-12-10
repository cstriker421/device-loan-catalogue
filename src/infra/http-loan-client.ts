// Infra layer: asks the Loan Service how many units of each model are free, forwarding the caller's token
// (so Loan checks the same user; no service secret is needed)
import type { LoanClient } from '../app/get-availability';

type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export function createHttpLoanClient(baseUrl: string, timeoutMs: number, fetchFn: FetchLike = fetch): LoanClient {
  return {
    async getAvailability(modelIds, bearerToken) {
      if (modelIds.length === 0) return {};
      const url = `${baseUrl}/api/availability?modelIds=${encodeURIComponent(modelIds.join(','))}`;
      const response = await fetchFn(url, {
        headers: { authorization: `Bearer ${bearerToken}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`Loan Service answered HTTP ${response.status}`);
      const body = (await response.json()) as { availability?: unknown };
      if (!body.availability || typeof body.availability !== 'object') {
        throw new Error('Loan Service response had no availability');
      }
      // Keep only real counts; anything else becomes "unknown" in the use case
      return Object.fromEntries(Object.entries(body.availability).filter(([, n]) => typeof n === 'number'));
    },
  };
}
