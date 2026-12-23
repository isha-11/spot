import { NAMES, chips, el, plural } from './site.js';
import data from './data.js';
import './quiz.js';
const $ = (id) => document.getElementById(id);
const table = (id, head, rows) => $(id).replaceChildren(
  ...(head ? [el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h))))] : []),
  el('tbody', {}, rows.map(({ us, cells }) => el('tr', { class: us ? 'us' : null }, cells.map((c, i) => el(i ? 'td' : 'th', i ? {} : { scope: 'row' }, c))))));
const of = (a, b) => `${a} of ${b}`;
const score = (s) => [of(s.right, s.of), of(s.caught, s.caughtOf), of(s.wrong, s.wrongOf)];

const S = data.sealed.systems, D = data.dev, E = data.esci, R = data.regression;
const HEAD = ['Right answers (accuracy)', 'Waste caught (recall)', 'Other searches blocked (false positives)'];
/** Wilson 95% interval, as whole percentages. */
const wilson = (k, n, z = 1.96) => { const p = k / n, d = 1 + z * z / n, m = (p + z * z / (2 * n)) / d, w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return `${Math.round((m - w) * 100)}% to ${Math.round((m + w) * 100)}%`; };
$('ci').textContent = `Spot’s true accuracy could be anywhere from ${wilson(S.spot.right, S.spot.of)}, and the plain prompt’s from ${wilson(S['llm-raw'].right, S['llm-raw'].of)} (95% Wilson intervals)`;
table('held', [`${S.spot.of} searches, 1 run`, ...HEAD], [
  { us: true, cells: ['Spot', ...score(S.spot)] },
  { cells: ['Same model, plain prompt', ...score(S['llm-raw'])] },
  { cells: ['Word-overlap rule, no model', ...score(S.dictionary)] },
  { cells: ['“30 clicks, no leads” rule, no model', ...score(S.threshold)] }]);
table('dev', [`${D.spot.of} answers`, ...HEAD], [
  { us: true, cells: ['Spot', ...score(D.spot)] },
  { cells: ['Spot’s prompt, before its checks', ...score(D.guided)] },
  { cells: ['Same model, plain prompt', ...score(D.unguided)] }]);
table('reg', [`${R.changed} of ${R.of} answers changed`, 'Answers'], [
  { us: true, cells: ['Right answer made wrong', R.harmful] },
  { cells: ['Wrong answer made right', R.beneficial] },
  { cells: ['Wrong before and after', R.wrongToWrong] }]);
table('esci-t', [`${E.n} rows, 1 run`, 'Right answers', 'Bad matches caught', 'Good matches wrongly blocked'], [
  { us: true, cells: ['Spot', E.spot.right, of(E.spot.caught, 125), of(E.spot.wrong, 125)] },
  { cells: ['Spot’s prompt, before its checks', E.guided.right, of(E.guided.caught, 125), of(E.guided.wrong, 125)] },
  { cells: ['Same model, plain prompt', E.raw.right, of(E.raw.caught, 125), of(E.raw.wrong, 125)] }]);
table('meta', null, [
  ['Model', D.model], ['Spent', `$${D.spent.toFixed(4)} of a $${D.cap.toFixed(2)} cap`],
  ['Time per answer', `${(D.p50 / 1000).toFixed(1)} s median, ${(D.p95 / 1000).toFixed(1)} s at the 95th percentile`],
  ['Second looks', `${D.verifier.attempts}, ${plural(D.verifier.failures, 'failure')}`], ['Case set hash', el('code', {}, D.hash.slice(0, 12))], ['Run on', D.date.slice(0, 10)],
].map((cells) => ({ cells })));
$('live').textContent = D.command;
$('probe').textContent = of(data.probes.right, data.probes.of);

/* every answer */
const LETTER = { exclude: 'B', keep: 'K', mismatch: 'F', investigate: 'A', wait: 'W' };
const mark = (d, want) => el('i', { class: d === want ? null : 'x', title: d ? NAMES[d] : 'No answer', 'aria-label': `${d ? NAMES[d] : 'No answer'}${d === want ? '' : ', wrong'}` , role: 'img' }, LETTER[d] ?? '–');
const missed = (g, k) => g[k].some((d) => d !== g.want);
const FILTER = { miss: ['Any miss', (g) => missed(g, 'plain') || missed(g, 'raw') || missed(g, 'final')], spot: ['Spot missed', (g) => missed(g, 'final')], all: ['All 37', () => true] };
chips($('grid-chips'), Object.entries(FILTER).map(([k, [t]]) => [k, t]), (k) => {
  const rows = data.grid.filter(FILTER[k][1]);
  $('grid-n').textContent = `Showing ${plural(rows.length, 'search')}. Three letters are three runs.`;
  table('all', ['Search', 'Right answer', 'Plain prompt', 'Spot before checks', 'Spot'], rows.map((g) => ({ cells: [g.text, NAMES[g.want], ...['plain', 'raw', 'final'].map((s) => el('span', { class: 'three' }, g[s].map((d) => mark(d, g.want))))] })));
}, 'Which searches to show')('miss');

/* behaviours */
const row = (h) => data.grid.find((g) => g.id === `${h.caseId}/${h.queryId}`);
$('behave').append(...data.behaviours.map((b) => el('article', {}, el('h3', {}, b.question), ...b.halves.map((h) => {
  const g = row(h);
  return el('div', { class: 'half' }, el('p', { class: 'q' }, g.text), el('p', { class: 'small soft' }, h.context), el('p', { class: 'small' }, 'Right answer: ', el('b', {}, NAMES[g.want]), ' ', el('span', { class: 'three' }, g.final.map((d) => mark(d, g.want)))));
}))));

/* the failure */
const f = row({ caseId: 'c029', queryId: 'q2' });
$('runs').append(...[0, 1, 2].map((r) => el('div', { class: 'paper' }, el('p', { class: 'soft small' }, `Run ${r + 1}`), el('p', { class: 'q' }, 'Model: ', el('b', {}, NAMES[f.raw[r]])), el('p', { class: 'q' }, 'After checks: ', el('b', { class: f.final[r] === f.want ? 'ok' : 'bad' }, NAMES[f.final[r]])), f.codes[r].length ? el('p', { class: 'q soft' }, f.codes[r].join(', ')) : null)));
