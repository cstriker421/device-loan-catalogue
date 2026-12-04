import { describe, it, expect } from 'vitest';
import { getAvailability } from './get-availability';
import type { LoanClient } from './get-availability';
import { createDeviceModel } from '../domain/device-model';

const models = [
  createDeviceModel({ id: 'dm-001', brand: 'Dell', model: 'XPS 13', category: 'laptop' }),
  createDeviceModel({ id: 'dm-002', brand: 'Apple', model: 'iPad', category: 'tablet' }),
];

/** Fake Loan Service that records what it was asked. */
class FakeLoanClient implements LoanClient {
  calls: { modelIds: readonly string[]; token: string }[] = [];
  constructor(private readonly behaviour: () => Promise<Record<string, number>>) {}
  getAvailability(modelIds: readonly string[], token: string) {
    this.calls.push({ modelIds, token });
    return this.behaviour();
  }
}

const deps = (loanClient: LoanClient, timeoutMs = 1000) => ({
  listModels: async () => models,
  loanClient,
  timeoutMs,
});

describe('getAvailability', () => {
  it('should return the counts from the Loan Service', async () => {
    const loan = new FakeLoanClient(async () => ({ 'dm-001': 3, 'dm-002': 0 }));
    const result = await getAvailability(deps(loan), 'caller-token');
    expect(result).toEqual({ availability: { 'dm-001': 3, 'dm-002': 0 }, loanUnavailable: false });
  });

  it('should forward the caller token and ask for every model', async () => {
    const loan = new FakeLoanClient(async () => ({}));
    await getAvailability(deps(loan), 'caller-token');
    expect(loan.calls).toEqual([{ modelIds: ['dm-001', 'dm-002'], token: 'caller-token' }]);
  });

  it('should report a model the Loan Service did not mention as unknown', async () => {
    const loan = new FakeLoanClient(async () => ({ 'dm-001': 2 }));
    const result = await getAvailability(deps(loan), 't');
    expect(result.availability).toEqual({ 'dm-001': 2, 'dm-002': null });
    expect(result.loanUnavailable).toBe(false);
  });

  it('should fall back to unknown when the Loan Service fails', async () => {
    const loan = new FakeLoanClient(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const result = await getAvailability(deps(loan), 't');
    expect(result.availability).toEqual({ 'dm-001': null, 'dm-002': null });
    expect(result.loanUnavailable).toBe(true);
    expect(result.reason).toBe('connect ECONNREFUSED');
  });

  it('should fall back to unknown when the Loan Service is too slow', async () => {
    const loan = new FakeLoanClient(() => new Promise(() => {})); // never answers
    const result = await getAvailability(deps(loan, 20), 't');
    expect(result.availability).toEqual({ 'dm-001': null, 'dm-002': null });
    expect(result.loanUnavailable).toBe(true);
    expect(result.reason).toContain('timed out');
  });

  it('should return an empty result when there are no device models', async () => {
    const loan = new FakeLoanClient(async () => ({}));
    const result = await getAvailability({ listModels: async () => [], loanClient: loan, timeoutMs: 1000 }, 't');
    expect(result).toEqual({ availability: {}, loanUnavailable: false });
  });
});
