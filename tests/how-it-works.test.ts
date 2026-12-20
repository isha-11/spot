import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const how = readFileSync('app/how-it-works/page.tsx', 'utf8');
const evals = readFileSync('app/evals/page.tsx', 'utf8');

describe('benchmark size wording', () => {
  it('names 20 development cases and 14 held-out cases on How it works', () => {
    expect(how).not.toContain('34-case');
    expect(how).toContain('All data is synthetic. The benchmark is 20 development cases and 14 held-out cases');
    expect(how).toContain('one author wrote');
  });

  it('does not call the benchmark 34 cases on Evaluations', () => {
    expect(evals).not.toContain('34-case');
  });
});
