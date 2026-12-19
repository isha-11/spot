import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Finding, IntentInput } from '../lib/intent/contracts';

const guardFindings = vi.fn();
const verifyExclusions = vi.fn();
vi.mock('../lib/intent/guard', () => ({ guardFindings: (...a: unknown[]) => guardFindings(...a) }));
vi.mock('../lib/intent/verify', () => ({ verifyExclusions: (...a: unknown[]) => verifyExclusions(...a) }));

import { reviewFindings } from '../lib/intent/review';

const input = { business: { id: 'b' } } as unknown as IntentInput;
const raw = [{ queryId: 'q1', decision: 'exclude' }] as unknown as Finding[];
const cand = [{ queryId: 'q1', decision: 'exclude' }] as unknown as Finding[];
const complete = vi.fn();
const options = { model: 'm', complete };
const result = (extra: Record<string, unknown> = {}) => ({
  findings: [], blocked: [], interventions: [], verificationCandidates: [], redactedQueryIds: [], ...extra,
});

beforeEach(() => {
  guardFindings.mockReset();
  verifyExclusions.mockReset();
  complete.mockReset();
});

describe('reviewFindings', () => {
  it('skips verification when there are no candidates', async () => {
    guardFindings.mockReturnValue(result());
    const r = await reviewFindings(input, raw, [], options);
    expect(verifyExclusions).not.toHaveBeenCalled();
    expect(guardFindings).toHaveBeenCalledTimes(1);
    expect(r.verified).toEqual([]);
  });

  it('reruns the guard with verified ids and keeps original candidates', async () => {
    guardFindings.mockReturnValueOnce(result({ verificationCandidates: cand }))
      .mockReturnValueOnce(result({ findings: ['final'] }));
    verifyExclusions.mockResolvedValue({ verified: ['q1'] });
    const r = await reviewFindings(input, raw, [], options);
    expect(verifyExclusions).toHaveBeenCalledWith(input, cand, options);
    expect(guardFindings.mock.calls[1][3]).toEqual(new Set(['q1']));
    expect(r.findings).toEqual(['final']);
    expect(r.verificationCandidates).toBe(cand);
    expect(r.verified).toEqual(['q1']);
  });

  it('does not rerun when nothing verified and reports the error', async () => {
    guardFindings.mockReturnValue(result({ verificationCandidates: cand }));
    verifyExclusions.mockResolvedValue({ verified: [], error: 'bad output' });
    const r = await reviewFindings(input, raw, [], options);
    expect(guardFindings).toHaveBeenCalledTimes(1);
    expect(r.verificationError).toBe('bad output');
    expect(r.verificationCandidates).toBe(cand);
  });

  it('propagates exceptions unchanged', async () => {
    const err = new Error('boom');
    guardFindings.mockReturnValue(result({ verificationCandidates: cand }));
    verifyExclusions.mockRejectedValue(err);
    await expect(reviewFindings(input, raw, [], options)).rejects.toBe(err);
  });
});
