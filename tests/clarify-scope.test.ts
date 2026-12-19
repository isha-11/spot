import { describe, expect, it } from 'vitest';
import { checkClarification, NARROW_NO, NARROW_YES, stripOwnerPrefix } from '../components/clarify-scope';

const Q = 'Does Northwind sell refurbished commercial espresso machines?';
const facts = [{ id: 'f_product', text: 'Sells new commercial espresso equipment to cafes, restaurants and offices.' }];
const check = (a: string, q: string | null = Q, f = facts) => checkClarification(q, a, f);

describe('clarification scope check', () => {
  it.each(['no, dont sell machines', 'no dont sell machines', "no, don't sell machines", 'no, don’t sell machines', 'No, we do not sell machines.', 'we do not sell machines'])(
    'flags broad denial: %s',
    (a) => {
      const r = check(a);
      expect(r.kind).toBe('broad');
      if (r.kind === 'broad') {
        expect(r.narrow).toBe(NARROW_NO);
        expect(r.fact.id).toBe('f_product');
      }
    },
  );

  it.each(['we don’t sell new machines', 'no, we do not sell new machines', 'no machines at all', 'we dont sell any machines at all'])(
    'flags new/all machine denial: %s',
    (a) => expect(check(a).kind).toBe('broad'),
  );

  it('handles the pasted owner prefix', () => {
    const pasted = `The business owner answered the question "${Q}" with: no, dont sell machines`;
    expect(stripOwnerPrefix(pasted)).toBe('no, dont sell machines');
    const r = check(pasted);
    expect(r.kind).toBe('broad');
    if (r.kind === 'broad') expect(r.statement).toBe('no, dont sell machines');
  });

  it('offers explicit choices for simple yes/no', () => {
    expect(check('No')).toMatchObject({ kind: 'simple', polarity: 'no', narrow: NARROW_NO, alternate: NARROW_YES });
    expect(check('yes!')).toMatchObject({ kind: 'simple', polarity: 'yes', narrow: NARROW_YES });
  });

  it.each([
    'We do sell refurbished units.',
    'no, we dont sell refurbished machines',
    'no, we only sell new machines',
    'We resell used machines from trade-ins',
    'Only on special order',
    '',
  ])('leaves ordinary answers alone: %s', (a) => expect(check(a).kind).toBe('ok'));

  it('stays bounded to this scenario', () => {
    expect(check('no, dont sell machines', 'Does Northwind offer leasing?').kind).toBe('ok');
    expect(check('no, dont sell machines', null).kind).toBe('ok');
    expect(check('no, dont sell machines', Q, [{ id: 'x', text: 'Sells coffee.' }]).kind).toBe('ok');
  });
});
