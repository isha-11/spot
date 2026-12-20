import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync('app/page.tsx', 'utf8');
const css = readFileSync('ui/styles/home.module.css', 'utf8');
const audit = readFileSync('components/AuditReplay.tsx', 'utf8');
const proof = readFileSync('components/ProofSequence.tsx', 'utf8');

describe('home page signpost', () => {
  it('places Under the hood between the product half and the engineering half', () => {
    const picks = page.indexOf('pickWrap');
    const heldOut = page.indexOf('<ProofSequence />');
    const signpost = page.indexOf('Under the hood');
    const trace = page.indexOf('<AuditReplay />');
    const code = page.indexOf('<CodeExcerpts />');
    expect(picks).toBeGreaterThan(0);
    expect(heldOut).toBeGreaterThan(picks);
    expect(signpost).toBeGreaterThan(heldOut);
    expect(trace).toBeGreaterThan(signpost);
    expect(code).toBeGreaterThan(trace);
    expect(page.match(/Under the hood/g)).toHaveLength(1);
    expect(page).toContain('The rest of this page is for engineers');
  });

  it('uses a paragraph eyebrow and keeps the trace heading at h2', () => {
    expect(page).toMatch(/<div className=\{s\.signpost\}>\s*<p className=\{s\.eyebrow\}>Under the hood<\/p>/);
    expect(audit).toContain('<h2 id="audit-heading">From search to confirmed negative keyword</h2>');
    expect(proof).toContain('<h2 id="proof-h"');
  });

  it('styles the signpost with shared tokens and no warning tone', () => {
    expect(css).toMatch(/\.signpost \{[^}]*border-top: 1px solid var\(--h-line\)/);
    expect(css).toMatch(/\.signpostText \{[^}]*color: var\(--h-dim\)/);
    expect(page).not.toContain('\u2014');
  });
});
