import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SEALED } from '../components/ProofSequence';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const report = read('eval/intent/results/dev-live-verified.json');
const dev = report.summary.systems;
const sealed = read('eval/intent/results/sealed.json');
const spot = sealed.summary.systems.spot.final;

describe('Homepage sealed results', () => {
  it('matches the sealed held-out report', () => {
    expect(sealed.caseCount).toBe(SEALED.cases);
    expect(sealed.runs).toBe(SEALED.runs);
    expect(spot.expectedQueries).toBe(SEALED.searches);
    expect(spot.exclude.tp).toBe(SEALED.blocksFound);
    expect(spot.exclude.tp + spot.exclude.fn).toBe(SEALED.blocksExpected);
    expect(spot.harmfulExclusions.count).toBe(SEALED.otherFlagged);
    expect(spot.harmfulExclusions.expectedNonExclude).toBe(SEALED.otherSearches);
    expect(spot.correctDecisions).toBe(SEALED.correct);
    expect(SEALED.blocksExpected + SEALED.otherSearches).toBe(SEALED.searches);
  });
});

describe('Synthetic development regression', () => {
  it('ties the score change to the recorded safeguard intervention', () => {
    const example = report.cases.find((c: { id: string }) => c.id === 'c029').queries.find((q: { id: string }) => q.id === 'q2');
    expect(example).toMatchObject({
      text: 'angle grinder burr bit',
      expected: 'exclude',
      predictions: { spot: [
        { raw: 'exclude', final: 'exclude' },
        { raw: 'exclude', final: 'investigate', codes: ['unsupported_exclusion'] },
        { raw: 'exclude', final: 'exclude' },
      ] },
    });
    expect(dev.spot.raw.correctDecisions - dev.spot.final.correctDecisions).toBe(1);
    expect(dev.spot.interventions.changed).toBe(1);
  });
  it('keeps the dev summary figures', () => {
    expect([dev.spot.final.correctDecisions, dev.spot.final.expectedQueries]).toEqual([108, 111]);
    expect([dev['llm-raw'].final.correctDecisions, dev['llm-raw'].final.expectedQueries]).toEqual([94, 111]);
  });
});
