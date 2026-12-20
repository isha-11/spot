import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSealed } from '../components/sealed-data';
import { SOURCE, sourceUrl } from '../lib/source';

const sealed = JSON.parse(readFileSync('eval/intent/results/sealed.json', 'utf8'));
const page = readFileSync('app/evals/page.tsx', 'utf8');
const home = readFileSync('app/page.tsx', 'utf8');
const build = readFileSync('scripts/build-pages.mjs', 'utf8');

describe('held-out evaluation section', () => {
  it('reports all four systems from the one-pass sealed report', () => {
    const h = buildSealed();
    expect(h.runs).toBe(1);
    expect(h.cases).toBe(14);
    expect(h.queries).toBe(33);
    const got = Object.fromEntries(h.columns.map((c) => [c.key, [c.correct, c.total, c.caught, c.caughtOf, c.wrong, c.wrongOf]]));
    expect(got).toEqual({
      dictionary: [23, 33, 2, 8, 0, 25],
      threshold: [17, 33, 1, 8, 0, 25],
      'llm-raw': [25, 33, 8, 8, 2, 25],
      spot: [26, 33, 8, 8, 1, 25],
    });
    expect(h.spotLead).toBe(1);
    for (const c of h.columns) expect(c.correct).toBe(sealed.summary.systems[c.key].final.correctDecisions);
  });

  it('states the sample limits with the real counts and does not reuse dev boilerplate', () => {
    expect(page).toContain('one more');
    expect(page).toMatch(/Spot got \{held\.spotLead\} more search right/);
    expect(page).toContain('does not show that Spot generalizes');
    expect(page).toContain('{held.cases} cases and {held.queries} searches');
    expect(page).not.toMatch(/sealed\.limitations|limitations\[/);
    expect(JSON.stringify(sealed.limitations)).toContain('20 cases');
  });

  it('links the original report and keeps dev and sealed sections distinct', () => {
    expect(sourceUrl(SOURCE.sealedReport)).toMatch(/eval\/intent\/results\/sealed\.json$/);
    expect(page).toContain('<SourceLink to="sealedReport" />');
    expect(page).toContain('01 Held-out result');
    expect(page).toContain('02 Development results');
    expect(page.indexOf('id="held-out"')).toBeLessThan(page.indexOf('id="results"'));
    expect(page).toMatch(/Run once\./);
  });

  it('moves the dev trace into a details block and leaves the home page alone', () => {
    expect(page).toMatch(/<details[^>]*>\s*<summary>[^<]*not the held-out set\)<\/summary>[\s\S]*<EvaluationTrace \/>/);
    expect(home).toContain('<EvaluationTrace />');
  });

  it('stages only sealed.json, never the lock file', () => {
    expect(build).toContain("SEALED_REPORT = 'sealed.json'");
    expect(build).not.toContain('sealed.lock');
  });

  it('has stacked cards for phones and keeps copy free of dashes', () => {
    const css = readFileSync('ui/styles/evals.module.css', 'utf8');
    expect(css).toMatch(/@media \(min-width: 40rem\) \{\s*\.cards \{ display: none; \}/);
    expect(page).not.toContain('\u2014');
    expect(readFileSync('components/sealed-data.ts', 'utf8')).not.toContain('\u2014');
  });
});
