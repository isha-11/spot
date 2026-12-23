// A small stand-in for the parts of zod that lib/intent/contracts.ts uses.
const fail = (path, message) => ({ path, message });
class Schema {
  constructor(check) { this.check = check; this.extra = []; this.isOptional = false; }
  with(fn) { const s = new Schema(this.check); s.extra = [...this.extra, fn]; s.isOptional = this.isOptional; return s; }
  run(v, path = []) {
    if (v === undefined && this.isOptional) return [];
    const issues = this.check(v, path);
    if (issues.length) return issues;
    for (const fn of this.extra) {
      const more = fn(v, path);
      issues.push(...more);
    }
    return issues;
  }
  optional() { const s = this.with(() => []); s.isOptional = true; return s; }
  refine(ok, message) { return this.with((v, p) => (ok(v) ? [] : [fail(p, message ?? 'invalid')])); }
  superRefine(fn) {
    return this.with((v, p) => {
      const out = [];
      fn(v, { addIssue: (i) => out.push(fail([...p, ...(i.path ?? [])], i.message)) });
      return out;
    });
  }
  min(n) { return this.refine((v) => (typeof v === 'string' ? v.length : v) >= n, `minimum ${n}`); }
  regex(re, message) { return this.refine((v) => re.test(v), message); }
  int() { return this.refine(Number.isSafeInteger, 'expected an integer'); }
  nonnegative() { return this.refine((v) => v >= 0, 'expected 0 or more'); }
  positive() { return this.refine((v) => v > 0, 'expected more than 0'); }
  safeParse(v) {
    const issues = this.run(v);
    return issues.length ? { success: false, error: { issues } } : { success: true, data: structuredClone(v) };
  }
  parse(v) {
    const r = this.safeParse(v);
    if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return r.data;
  }
}
const type = (name, ok) => () => new Schema((v, p) => (ok(v) ? [] : [fail(p, `expected ${name}`)]));
export const z = {
  string: type('string', (v) => typeof v === 'string'),
  number: type('number', (v) => typeof v === 'number' && Number.isFinite(v)),
  enum: (values) => new Schema((v, p) => (values.includes(v) ? [] : [fail(p, 'unexpected value')])),
  array: (item) => new Schema((v, p) => (Array.isArray(v) ? v.flatMap((x, i) => item.run(x, [...p, i])) : [fail(p, 'expected an array')])),
  strictObject: (shape) => new Schema((v, p) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return [fail(p, 'expected an object')];
    const issues = Object.keys(v).filter((k) => !Object.hasOwn(shape, k)).map((k) => fail([...p, k], 'unknown key'));
    for (const [k, s] of Object.entries(shape)) issues.push(...s.run(v[k], [...p, k]));
    return issues;
  }),
};
