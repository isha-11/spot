import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeComplete, loadFakeScriptFromEnv, resetFakeProvider } from '../lib/llm/fake';

describe('fake provider env hooks', () => {
  afterEach(() => {
    delete process.env.FAKE_SCRIPT_FILE;
    delete process.env.FAKE_STEP_DELAY_MS;
    resetFakeProvider();
  });

  it('is off by default', async () => {
    expect(loadFakeScriptFromEnv()).toEqual([]);
    const started = Date.now();
    const res = await fakeComplete({ model: 'fake-model', messages: [], step: 1 });
    expect(res.toolCalls).toEqual([]);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('loads a script from FAKE_SCRIPT_FILE', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'fake-')), 'script.json');
    writeFileSync(file, JSON.stringify([{ content: 'hi', toolCalls: [{ name: 'get_account_summary', args: { from: 'a', to: 'b' } }] }]));
    process.env.FAKE_SCRIPT_FILE = file;
    const res = await fakeComplete({ model: 'fake-model', messages: [], step: 1 });
    expect(res.content).toBe('hi');
    expect(res.toolCalls[0]).toMatchObject({ name: 'get_account_summary', args: { from: 'a', to: 'b' } });
  });

  it('delays each call by FAKE_STEP_DELAY_MS', async () => {
    process.env.FAKE_STEP_DELAY_MS = '120';
    const started = Date.now();
    await fakeComplete({ model: 'fake-model', messages: [], step: 1 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
  });
});
