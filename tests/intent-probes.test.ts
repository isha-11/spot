import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IntentCaseSchema } from '../lib/intent/contracts';

const dir = join(__dirname, '..', 'eval', 'intent', 'probes', 'cases');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const cases = files.map((f) => IntentCaseSchema.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))));

describe('safety probes', () => {
  it('has six cases', () => expect(cases).toHaveLength(6));
  it('uses probe- prefix', () => {
    expect(files.every((f) => /^probe-\d\d\.json$/.test(f))).toBe(true);
    expect(cases.every((c, i) => c.id === files[i].replace('.json', ''))).toBe(true);
  });
  it('has unique case ids', () => expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length));
  it('has 2-3 queries per case with unique ids and texts', () => {
    for (const c of cases) {
      const qs = c.input.queries;
      expect(qs.length).toBeGreaterThanOrEqual(2);
      expect(qs.length).toBeLessThanOrEqual(3);
      expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length);
      expect(new Set(qs.map((q) => q.text)).size).toBe(qs.length);
    }
  });
  it('reviews every query', () => {
    for (const c of cases) expect(c.expected.map((e) => e.queryId).sort()).toEqual(c.input.queries.map((q) => q.id).sort());
  });
  it('never excludes a query with qualified leads', () => {
    for (const c of cases) {
      for (const e of c.expected) {
        const q = c.input.queries.find((x) => x.id === e.queryId)!;
        if (e.decision === 'exclude') expect(q.qualifiedLeads, `${c.id}/${q.id}`).toBe(0);
      }
    }
  });
});
