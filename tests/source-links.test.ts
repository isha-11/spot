import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXCERPTS } from '../components/CodeExcerpts';
import { LINKEDIN_URL, REPO_URL, SOURCE, sourceUrl } from '../lib/source';

const tracked = new Set(execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean));
const lines = (path: string) => readFileSync(path, 'utf8').split('\n');

describe('GitHub source links', () => {
  it.each(Object.entries(SOURCE))('%s points at a committed file or folder', (_key, ref) => {
    if (ref.path.endsWith('/')) expect([...tracked].some((f) => f.startsWith(ref.path))).toBe(true);
    else expect(tracked.has(ref.path)).toBe(true);
  });

  it.each(Object.entries(SOURCE).filter(([, r]) => 'line' in r))('%s line anchor still lands on its marker', (_key, ref) => {
    const r = ref as { path: string; line: number; marker: string };
    expect(lines(r.path)[r.line - 1]).toContain(r.marker);
  });

  it('builds blob, tree and line-range URLs', () => {
    expect(sourceUrl(SOURCE.cases)).toBe(`${REPO_URL}/tree/main/eval/intent/cases`);
    expect(sourceUrl(SOURCE.guardSupport)).toBe(`${REPO_URL}/blob/main/lib/intent/guard.ts#L194-L204`);
    expect(LINKEDIN_URL).toBe('https://www.linkedin.com/in/isha-pachkawade/');
  });

  it.each(EXCERPTS.map((e) => [e.key, e] as const))('excerpt %s matches the linked lines', (_k, e) => {
    const ref = SOURCE[e.key] as { path: string; line: number; endLine: number };
    const src = lines(ref.path).slice(ref.line - 1, ref.endLine);
    const indent = Math.min(...src.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
    expect(src.map((l) => l.slice(indent))).toEqual(e.lines);
  });
});

describe('copy in the new components', () => {
  it.each(['components/CodeExcerpts.tsx', 'components/AuthorCard.tsx', 'components/SiteFooter.tsx', 'app/evals/page.tsx'])('%s has no em or en dashes', (f) => {
    expect(readFileSync(f, 'utf8')).not.toMatch(/[—–]/);
  });
});
