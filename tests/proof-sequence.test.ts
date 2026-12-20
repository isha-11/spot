import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SEALED } from '../components/ProofSequence';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const report = read('eval/intent/results/dev-live-verified.json');
const dev = report.summary.systems;
const sealed = read('eval/intent/results/sealed.json');
const spot = sealed.summary.systems.spot.final;

describe('Homepage sealed results', () => {
  it('derives every figure from the sealed report', () => {
    expect(SEALED).toEqual({
      cases: sealed.caseCount,
      searches: spot.expectedQueries,
      blocksExpected: spot.exclude.tp + spot.exclude.fn,
      blocksFound: spot.exclude.tp,
      otherSearches: spot.harmfulExclusions.expectedNonExclude,
      otherFlagged: spot.harmfulExclusions.count,
      correct: spot.correctDecisions,
    });
  });
  it('matches the reported headline numbers', () => {
    expect(SEALED).toMatchObject({ cases: 14, searches: 33, blocksFound: 8, blocksExpected: 8, otherFlagged: 1, otherSearches: 25, correct: 26 });
    expect(sealed.runs).toBe(1);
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
