// Tests engine/ against Spot's own source. Usage: node tools/test.mjs <path-to-spot-clone>
//  1. Runs Spot's own unit tests against the browser build.
//  2. Runs the original TypeScript (with Node's real crypto) and the browser build on every
//     benchmark case and demo story, and compares the outputs.
//  3. Runs the four fault runs and checks what reached the account.
// zod is not installed here, so both sides of 2 use shim/zod.js. Part 1 runs Spot's contract tests against it.
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { existsSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { isDeepStrictEqual, inspect } from 'node:util';
import { join, posix } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const SRC = process.argv[2];
const ROOT = join(import.meta.dirname, '..');
const url = (p) => pathToFileURL(p).href;

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'zod') return next(url(join(ROOT, 'engine/shim/zod.js')), ctx);
    if (spec.startsWith('.') && ctx.parentURL?.endsWith('.ts')) {
      const p = fileURLToPath(new URL(spec + '.ts', ctx.parentURL));
      if (existsSync(p)) return next(url(p), ctx);
    }
    return next(spec, ctx);
  },
});

// --- a very small vitest ---
let passed = 0, failed = [];
const has = (a, b) => (b && typeof b === 'object' && !(b instanceof RegExp) ? Object.entries(b).every(([k, v]) => has(a?.[k], v)) : Object.is(a, b));
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const matchers = {
  toBe: Object.is, toEqual: (a, b) => isDeepStrictEqual(plain(a), plain(b)), toBeNull: (a) => a === null, toBeDefined: (a) => a !== undefined,
  toBeUndefined: (a) => a === undefined, toBeTruthy: (a) => !!a, toContain: (a, b) => a.includes(b), toHaveLength: (a, n) => a.length === n,
  toMatch: (a, b) => (b instanceof RegExp ? b.test(a) : a.includes(b)), toMatchObject: has, toBeGreaterThan: (a, b) => a > b,
  toBeGreaterThanOrEqual: (a, b) => a >= b, toBeLessThanOrEqual: (a, b) => a <= b,
  toThrow: (f, m) => { try { f(); return false; } catch (e) { return !m || (m instanceof RegExp ? m.test(e.message) : e.message.includes(m)); } },
};
const expect = (a, note) => {
  const make = (neg) => Object.fromEntries(Object.entries(matchers).map(([k, fn]) => [k, (...b) => {
    if (!!fn(a, ...b) === neg) throw new Error(`${note ?? ''} ${neg ? 'not ' : ''}${k} ${inspect(b)} got ${inspect(a, { depth: 3 })}`);
  }]));
  return { ...make(false), not: make(true) };
};
const queue = [];
const it = (name, fn) => queue.push([name, fn]);
it.each = (list) => (name, fn) => list.forEach((row) => it(name, () => (Array.isArray(row) ? fn(...row) : fn(row))));
const describe = (_, fn) => fn(); describe.each = it.each;
globalThis.__vitest = { describe, it, test: it, expect };

const SUITES = ['intent-matching', 'intent-support', 'intent-claims', 'intent-contracts', 'intent-guard', 'intent-showcase'];
for (const name of SUITES) {
  let js = stripTypeScriptTypes(readFileSync(join(SRC, 'tests', `${name}.test.ts`), 'utf8'), { mode: 'strip' });
  js = js.replace(/import\s*\{([^}]*)\}\s*from\s*'vitest';/, 'const {$1} = globalThis.__vitest;')
    .replace(/from\s+'\.\.\/([^']+)'/g, (_, p) => `from '${url(join(ROOT, 'engine', p + '.js'))}'`);
  const tmp = join(ROOT, 'tools', `.${name}.tmp.mjs`);
  writeFileSync(tmp, js);
  const before = passed + failed.length;
  try {
    await import(url(tmp));
    for (const [n, fn] of queue.splice(0)) { try { await fn(); passed++; } catch (e) { failed.push(`${name}: ${n}: ${e.message}`); } }
  } catch (e) { failed.push(`${name}: could not load: ${e.message}`); } finally { rmSync(tmp); }
  console.log(`  ${name}: ${passed + failed.length - before} tests`);
}
console.log(`1. Spot's own unit tests on the browser build: ${passed} passed, ${failed.length} failed`);
failed.forEach((f) => console.log('   ', f.slice(0, 400)));

// --- original against browser build ---
const load = async (base, ext) => Object.assign({}, ...(await Promise.all(['matching', 'support', 'claims', 'contracts', 'guard', 'stories'].map((m) => import(url(join(base, 'lib/intent', m + ext)))))));
const [orig, port] = [await load(SRC, '.ts'), await load(join(ROOT, 'engine'), '.js')];
const inputs = [];
for (const f of readdirSync(join(SRC, 'eval/intent/cases'))) inputs.push([f, JSON.parse(readFileSync(join(SRC, 'eval/intent/cases', f), 'utf8')).input]);
for (const f of readdirSync(join(SRC, 'eval/intent/probes/cases'))) inputs.push([f, JSON.parse(readFileSync(join(SRC, 'eval/intent/probes/cases', f), 'utf8')).input]);
for (const s of ['northwind', 'northpeak', 'coolbreeze']) inputs.push([s, orig.demoStory(s).input]);
let same = 0, diff = [];
const compare = (label, f) => { const [a, b] = [f(orig), f(port)]; isDeepStrictEqual(a, b) ? same++ : diff.push(label); };
const REASONS = ['The business does not offer this.', 'Blocking this will save $300 a month.', 'It had 12 clicks and no leads.'];
for (const [name, input] of inputs) {
  compare(`${name} schema`, (m) => m.IntentInputSchema.safeParse(input).success);
  compare(`${name} fingerprint`, (m) => m.auditFingerprint(input, []));
  const rows = input.queries.map((q) => ({ ...q, campaignId: input.business.id }));
  for (const q of input.queries) {
    for (const matchType of ['exact', 'phrase', 'broad']) for (const text of [q.text, ...q.text.split(' ')]) {
      compare(`${name} ${text}`, (m) => m.simulateNegatives(rows, [{ text, matchType, scope: 'adGroup', scopeId: q.adGroupId }]));
    }
  }
  const all = [...input.business.facts.map((f) => f.id)];
  for (const decision of port.DECISIONS) for (const reason of REASONS) for (const fact of [null, ...all]) {
    const raw = input.queries.map((q) => ({ queryId: q.id, decision, reason, factIds: [q.id, ...(fact ? [fact] : [])], ...(decision === 'investigate' ? { question: 'Is it sold?' } : {}) }));
    compare(`${name} guard ${decision}`, (m) => m.guardFindings(input, raw));
  }
}
console.log(`2. Original against browser build on ${inputs.length} inputs: ${same} of ${same + diff.length} outputs identical`);
diff.slice(0, 5).forEach((d) => console.log('   ', d));

// --- faults ---
const { runBlock } = await import(url(join(ROOT, 'engine/run.js')));
const want = { none: ['confirmed', 1, 1], lost: ['confirmed', 2, 1], kill: ['confirmed', 2, 1], drift: ['failed', 0, 0] };
let bad = 0;
for (const [fault, w] of Object.entries(want)) {
  const r = await runBlock({ fault });
  const got = [r.result.outcome, r.writes, r.changes];
  if (!isDeepStrictEqual(got, w)) bad++;
  console.log(`3. ${fault}: ${got[0]}, ${got[1]} write requests, ${got[2]} changes in the account${r.result.error ? ` (${r.result.error})` : ''}`);
}
// Without one safeguard, on How it works.
const weak = { key: ['lost', 'failed', 2, 1], recheck: ['drift', 'confirmed', 1, 1] };
for (const [without, [fault, ...w]] of Object.entries(weak)) {
  const r = await runBlock({ fault, without }), got = [r.ledger.outcome, r.writes, r.changes];
  if (!isDeepStrictEqual(got, w)) bad++;
  console.log(`4. ${fault} without the ${without}: ${got[0]}, ${got[1]} write requests, ${got[2]} changes`);
}
process.exitCode = failed.length || diff.length || bad ? 1 : 0;
