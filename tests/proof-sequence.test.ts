import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROOF_PANELS, pct } from '../components/ProofSequence';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const dev = read('eval/intent/results/dev-live-verified.json').summary.systems;
const esci = read('eval/esci/results/train-v1.json').systems;

describe('ProofSequence figures', () => {
  it('matches the committed synthetic dev summary', () => {
    const [spot, plain] = PROOF_PANELS[0].rows;
    expect([spot.right, spot.total]).toEqual([dev.spot.final.correctDecisions, dev.spot.final.expectedQueries]);
    expect([plain.right, plain.total]).toEqual([dev['llm-raw'].final.correctDecisions, dev['llm-raw'].final.expectedQueries]);
  });
  it('matches the committed ESCI diagnostic', () => {
    const [spot, plain] = PROOF_PANELS[1].rows;
    expect([spot.right, spot.total]).toEqual([esci.spot.primary.strictEiAccuracy.k, esci.spot.primary.strictEiAccuracy.n]);
    expect([plain.right, plain.total]).toEqual([esci.raw.primary.strictEiAccuracy.k, esci.raw.primary.strictEiAccuracy.n]);
  });
  it('rounds percentages to one decimal', () => {
    expect(pct(108, 111)).toBe(97.3);
    expect(pct(169, 250)).toBe(67.6);
  });
});
