import { ProviderError } from '../integrations/provider.client.js';

export const delays = [10, 30, 60, 120, 300];
export const lookupDelay = 120;
export const leaseSeconds = 60;
export type Work = 'PENDING' | 'PROCESSING';

export function classify(error: unknown, work: Work) {
  const code =
    error instanceof ProviderError
      ? error.subCode || error.code
      : 'NETWORK_OR_UNKNOWN';
  if (work === 'PENDING' && ['4001', '4009', '4013'].includes(code))
    return { code, action: 'FAIL' } as const;
  if (['4010', '5013', '2001', '1003', '1004'].includes(code))
    return { code, action: 'REVIEW' } as const;
  return { code, action: 'RETRY' } as const;
}
