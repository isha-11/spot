import { describe, expect, it } from 'vitest';
import { PROOF_PANELS, pct } from '../components/ProofSequence';

describe('ProofSequence figures', () => {
  it('uses the published denominators and counts', () => {
    expect(PROOF_PANELS.map((p) => p.rows.map((r) => `${r.right}/${r.total}`))).toEqual([
      ['108/111', '94/111'],
      ['169/250', '183/250'],
    ]);
  });
  it('rounds percentages to one decimal', () => {
    expect(pct(108, 111)).toBe(97.3);
    expect(pct(169, 250)).toBe(67.6);
  });
});
