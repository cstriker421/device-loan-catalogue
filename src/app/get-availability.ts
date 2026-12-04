// Application layer: how many units of each device model are free right now.
// The stock lives in the Loan Service, so we ask it, forwarding the caller's token.
// If Loan is slow or down the answer is "unknown" (null) rather than an error.

import type { DeviceModel } from '../domain/device-model';

/** Port for the Loan Service. */
export type LoanClient = {
  /** Available unit count per model id, for the given caller. */
  getAvailability(modelIds: readonly string[], bearerToken: string): Promise<Record<string, number>>;
};

/** A number, or null when it could not be determined. */
export type Availability = Record<string, number | null>;

export type AvailabilityDeps = {
  listModels: () => Promise<readonly DeviceModel[]>;
  loanClient: LoanClient;
  timeoutMs: number;
};

export type AvailabilityResult = {
  availability: Availability;
  loanUnavailable: boolean;
  /** Why the fallback was used. Only set when loanUnavailable is true. */
  reason?: string;
};

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Loan Service timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });

export async function getAvailability(
  deps: AvailabilityDeps,
  bearerToken: string,
): Promise<AvailabilityResult> {
  const ids = (await deps.listModels()).map((model) => model.id);
  try {
    const counts = await withTimeout(deps.loanClient.getAvailability(ids, bearerToken), deps.timeoutMs);
    return {
      availability: Object.fromEntries(ids.map((id) => [id, counts[id] ?? null])),
      loanUnavailable: false,
    };
  } catch (error) {
    return {
      availability: Object.fromEntries(ids.map((id) => [id, null])),
      loanUnavailable: true,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
