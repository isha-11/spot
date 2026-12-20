import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const run = (base: string) =>
  spawnSync(process.execPath, ['scripts/build-pages.mjs'], {
    encoding: 'utf8',
    env: { ...process.env, PAGES_BASE: base },
  });

const loadConfig = async (base: string | undefined) => {
  vi.resetModules();
  if (base === undefined) delete process.env.PAGES_BASE;
  else process.env.PAGES_BASE = base;
  return (await import('../scripts/pages/next.config')).default;
};

afterEach(() => {
  delete process.env.PAGES_BASE;
  vi.resetModules();
});

describe('pages build base path', () => {
  it('rejects a PAGES_BASE that is not empty or a single rooted path', () => {
    for (const bad of ['spot-demo', '/a/b', '//spot-demo', '/spot demo', '/.']) {
      const res = run(bad);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('invalid PAGES_BASE');
    }
  });

  it('defaults the staged basePath to /spot-demo and follows PAGES_BASE otherwise', async () => {
    expect((await loadConfig(undefined)).basePath).toBe('/spot-demo');
    expect((await loadConfig('/spot-demo-preview')).basePath).toBe('/spot-demo-preview');
    expect((await loadConfig('')).basePath).toBe('');
  });

  it('forwards the resolved base path to the staged next build', () => {
    const build = readFileSync('scripts/build-pages.mjs', 'utf8');
    expect(build).toMatch(/PAGES_BASE:\s*BASE/);
    expect(build).toContain("const DEFAULT_BASE = '/spot-demo'");
  });
});
