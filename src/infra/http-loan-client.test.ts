import { describe, it, expect } from 'vitest';
import { createHttpLoanClient } from './http-loan-client';

const BASE = 'https://loan.example.net';

function fakeFetch(reply: { ok?: boolean; status?: number; body?: unknown }) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers });
    return { ok: reply.ok ?? true, status: reply.status ?? 200, json: async () => reply.body };
  };
  return { fetchFn, calls };
}

describe('createHttpLoanClient', () => {
  it('should ask for every model in one call and forward the caller token', async () => {
    const { fetchFn, calls } = fakeFetch({ body: { availability: { 'dm-001': 2, 'dm-002': 0 } } });
    const client = createHttpLoanClient(BASE, 1000, fetchFn);
    expect(await client.getAvailability(['dm-001', 'dm-002'], 'tok')).toEqual({ 'dm-001': 2, 'dm-002': 0 });
    expect(calls).toEqual([{ url: `${BASE}/api/availability?modelIds=dm-001%2Cdm-002`, headers: { authorization: 'Bearer tok' } }]);
  });

  it('should not call the Loan Service when there are no models', async () => {
    const { fetchFn, calls } = fakeFetch({ body: {} });
    expect(await createHttpLoanClient(BASE, 1000, fetchFn).getAvailability([], 'tok')).toEqual({});
    expect(calls).toHaveLength(0);
  });

  it('should fail on a non-200 answer so the caller falls back to unknown', async () => {
    const { fetchFn } = fakeFetch({ ok: false, status: 401, body: {} });
    await expect(createHttpLoanClient(BASE, 1000, fetchFn).getAvailability(['dm-001'], 'tok')).rejects.toThrow('HTTP 401');
  });

  it('should fail on a body without availability, and drop values that are not numbers', async () => {
    await expect(createHttpLoanClient(BASE, 1000, fakeFetch({ body: { oops: 1 } }).fetchFn).getAvailability(['dm-001'], 't')).rejects.toThrow('no availability');
    const odd = fakeFetch({ body: { availability: { 'dm-001': 3, 'dm-002': 'many' } } });
    expect(await createHttpLoanClient(BASE, 1000, odd.fetchFn).getAvailability(['dm-001', 'dm-002'], 't')).toEqual({ 'dm-001': 3 });
  });
});
