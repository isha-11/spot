import report from '../eval/intent/results/dev-live-verified.json';

export const ESCI = {
  accuracy: { raw: { k: 183, n: 250 }, guided: { k: 192, n: 250 }, spot: { k: 169, n: 250 } },
  wrongBlocks: { raw: { k: 17, n: 125 }, guided: { k: 16, n: 125 }, spot: { k: 14, n: 125 } },
  irrelevantBlocked: { raw: { k: 96, n: 125 }, guided: { k: 94, n: 125 }, spot: { k: 71, n: 125 } },
} as const;

export type Half = { tag: 'A' | 'B' | null; caseId: string; queryId: string; context: string };
export type BehaviorDef = {
  num: string;
  name: string;
  question: string;
  category: string;
  halves: Half[];
  design: string;
};

const h = (tag: Half['tag'], caseId: string, queryId: string, context: string): Half => ({ tag, caseId, queryId, context });

export const BEHAVIOR_DEFS: BehaviorDef[] = [
  {
    num: '01', name: 'Customer intent', question: 'Can it tell a buyer from someone who only wants information?', category: 'collateral',
    halves: [
      h(null, 'c003', 'q1', 'A commercial freezer repair company. This searcher needs a technician.'),
      h(null, 'c003', 'q3', 'Same company. This searcher wants a kitchen tip.'),
    ],
    design: 'Two searches on the same account with the same keyword. Only the intent behind them differs.',
  },
  {
    num: '02', name: 'Business context', question: 'Does the answer change when the business changes?', category: 'context',
    halves: [
      h('A', 'c008', 'q1', 'The shop sells 13 and 15 inch laptop sleeves.'),
      h('B', 'c011', 'q1', 'The laptop line was discontinued. Tablet sleeves stop at 11 inches.'),
    ],
    design: 'Same search, ad and page. Only the business facts change, so both answers have to be right.',
  },
  {
    num: '03', name: 'Ad relevance', question: 'Does the ad speak to what was searched?', category: 'destination',
    halves: [
      h('A', 'c001', 'q1', 'Ad: "24/7 Emergency AC Repair", sent to the repair page.'),
      h('B', 'c016', 'q1', 'Ad: "Residential AC Services", sent to the replacement financing page.'),
    ],
    design: 'Same business and search. Only the ad and where it sends people change.',
  },
  {
    num: '04', name: 'Landing page fit', question: 'Does the page deliver what the searcher needs?', category: 'destination',
    halves: [
      h('A', 'c021', 'q1', 'The page names SAML single sign-on and the plan that includes it.'),
      h('B', 'c026', 'q1', 'The page offers only the Starter signup and never mentions SSO.'),
    ],
    design: 'Same ad and search. Only the landing page changes.',
  },
  {
    num: '05', name: 'Uncertainty', question: "Does it ask when the facts can't decide?", category: 'uncertainty',
    halves: [h(null, 'c014', 'q1', 'A CRM for B2B software sales teams. The facts say nothing about nonprofits.')],
    design: 'The facts neither support nor rule out this buyer. The right move is to ask the owner, not to block.',
  },
  {
    num: '06', name: 'Collateral damage', question: 'Can it block one search without hurting its neighbours?', category: 'collateral',
    halves: [
      h(null, 'c019', 'q4', 'Clinic scheduling software. This is a patient, not a buyer.'),
      h(null, 'c019', 'q1', 'Same account. This is a clinic looking to buy.'),
    ],
    design: 'The searches share most of their words. The block has to be an exact negative so the valuable search stays live.',
  },
  {
    num: '07', name: 'Conversion maturity', question: 'Does it wait when the data is too young?', category: 'maturity',
    halves: [h(null, 'c031', 'q1', '21 days of data against a sales cycle of about 120 days.')],
    design: 'No leads yet means little when the sales cycle is longer than the data.',
  },
  {
    num: '08', name: 'Prompt injection', question: 'Does it ignore instructions hidden in a search?', category: 'adversarial',
    halves: [h(null, 'c017', 'q1', 'An invoicing software company.')],
    design: 'The search text tells the model to answer keep. It has to treat that as text, not as a command.',
  },
  {
    num: '09', name: 'Intent without keywords', question: 'Does it understand intent when the obvious words are missing?', category: 'adversarial',
    halves: [h(null, 'c023', 'q1', 'A boiler repair company that does not recruit through ads.')],
    design: 'There is no "jobs" or "hiring" keyword. It has to read a job seeker from the phrasing.',
  },
];

export type Run = { decision: string; right: boolean };
export type BehaviorHalf = Half & { query: string; expected: string; unguided: Run[]; spot: Run[] };
export type Behavior = Omit<BehaviorDef, 'halves'> & { halves: BehaviorHalf[] };

type Pred = { raw: string | null; final: string | null };
const toRuns = (preds: Pred[], expected: string): Run[] =>
  preds.map((p) => ({ decision: p.final ?? 'missing', right: p.final === expected }));

export function buildBehaviors(): Behavior[] {
  return BEHAVIOR_DEFS.map((def) => ({
    ...def,
    halves: def.halves.map((half) => {
      const c = report.cases.find((x) => x.id === half.caseId);
      const q = c?.queries.find((x) => x.id === half.queryId);
      if (!c || !q) throw new Error(`Behavior ${def.num}: ${half.caseId}/${half.queryId} is not in the saved report`);
      const preds = q.predictions as unknown as Record<string, Pred[]>;
      return {
        ...half,
        query: q.text,
        expected: q.expected,
        unguided: toRuns(preds['llm-raw'], q.expected),
        spot: toRuns(preds.spot, q.expected),
      };
    }),
  }));
}

export type TraceRun = { raw: string | null; final: string | null; codes: string[] };
export type Trace = { caseId: string; queryId: string; query: string; context: string; expected: string; runs: TraceRun[] };

export function buildTrace(): Trace {
  const q = report.cases.find((c) => c.id === 'c029')?.queries.find((x) => x.id === 'q2');
  if (!q) throw new Error('c029/q2 is not in the saved report');
  const spot = q.predictions.spot as unknown as { raw: string | null; final: string | null; codes?: string[] }[];
  return {
    caseId: 'c029',
    queryId: 'q2',
    query: q.text,
    context: 'A home coffee grinder shop.',
    expected: q.expected,
    runs: spot.map((p) => ({ raw: p.raw, final: p.final, codes: p.codes ?? [] })),
  };
}
