import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSealed } from '../components/sealed-data';
import { SOURCE, sourceUrl } from '../lib/source';

const sealed = JSON.parse(readFileSync('eval/intent/results/sealed.json', 'utf8'));
const page = readFileSync('app/evals/page.tsx', 'utf8');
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

  it('derives the written claims from the data', () => {
    const { spot, unguided, spotLead } = buildSealed();
    expect(spot.caught).toBe(spot.caughtOf);
    expect(unguided.caught).toBe(unguided.caughtOf);
    expect(spot.wrong).toBeLessThan(unguided.wrong);
    expect(spotLead).toBeGreaterThan(0);
    expect(page).toContain('{held.spot.wrong}');
    expect(page).toContain('{held.spotLead}');
    expect(page).toContain('{held.queries} searches from {held.cases}');
    expect(page).not.toMatch(/sealed\.limitations|limitations\[/);
  });

  it('links the original report and keeps dev and sealed sections distinct', () => {
    expect(sourceUrl(SOURCE.sealedReport)).toMatch(/eval\/intent\/results\/sealed\.json$/);
    expect(page).toContain('<SourceLink to="sealedReport" />');
    expect(page).toMatch(/<SectionHead[^>]*num="01" term="[^"]*[Hh]eld-out[^"]*"/);
    expect(page).toMatch(/<SectionHead[^>]*num="02"/);
    expect(page.indexOf('id="held-out"')).toBeLessThan(page.indexOf('id="results"'));
  });

  it('puts the dev trace in a details block', () => {
    expect(page).toMatch(/<details[^>]*>\s*<summary>[^<]*not the held-out set\)<\/summary>[\s\S]*<EvaluationTrace \/>/);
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
