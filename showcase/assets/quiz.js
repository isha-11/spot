// The opening of Evaluations: the visitor answers five of the benchmark's own searches.
import { NAMES, el, plural, usd } from './site.js';
import data from './data.js';
const $ = (id) => document.getElementById(id);
const Q = data.quiz, right = (k) => Q.reduce((n, q) => n + q[k].filter((d) => d === q.want).length, 0);
let at = 0, score = 0;
const runs = (q, k) => `${q[k].filter((d) => d === q.want).length} of ${q[k].length} right`;

function ask(focus) {
  const q = Q[at];
  $('face-q').dataset.mood = 'flat';
  $('quiz').replaceChildren(
    el('p', { class: 'small soft' }, `Search ${at + 1} of ${Q.length}, for ${q.shop}`),
    el('p', { class: 'ask-q', tabindex: '-1' }, q.text),
    el('p', { class: 'q soft' }, `${plural(q.clicks, 'click')}, ${usd(q.costCents)}, ${plural(q.leads, 'lead')}. ${q.days} days of data, ${q.cycle}-day sales cycle.`),
    el('dl', { class: 'given' }, el('dt', {}, 'Shop says'), el('dd', {}, q.facts.join(' ')), el('dt', {}, 'Ad'), el('dd', {}, `${q.ad.join('. ').replace(/\.$/, '')}.`), el('dt', {}, 'Page'), el('dd', {}, q.page.join('. '))),
    el('div', { class: 'chips', role: 'group', 'aria-label': 'Your answer' }, Object.entries(NAMES).map(([d, name]) => el('button', { type: 'button', class: 'chip', onclick: () => tell(d) }, name))));
  if (focus) $('quiz').querySelector('.ask-q').focus({ preventScroll: true });
}
function tell(d) {
  const q = Q[at], ok = d === q.want, end = at === Q.length - 1;
  if (ok) score++;
  $('face-q').dataset.mood = ok ? 'pleased' : 'stern';
  $('quiz').replaceChildren(
    el('p', { class: 'q soft' }, q.text),
    el('p', { class: `call ${ok ? 'ok' : 'bad'}`, tabindex: '-1' }, ok ? `Right. ${NAMES[q.want]}.` : `The key says ${NAMES[q.want].toLowerCase()}.`),
    el('p', {}, q.why),
    el('dl', { class: 'given' }, el('dt', {}, 'You'), el('dd', {}, NAMES[d]), el('dt', {}, 'Plain prompt'), el('dd', {}, runs(q, 'plain')), el('dt', {}, 'Spot'), el('dd', {}, runs(q, 'final'))),
    el('button', { type: 'button', class: 'btn', onclick: () => { at++; end ? finish() : ask(true); } }, end ? 'See your score' : 'Next search'));
  $('quiz').querySelector('.call').focus({ preventScroll: true });
}
function finish() {
  $('face-q').dataset.mood = 'pleased';
  const n = Q.length * Q[0].final.length, D = data.dev;
  $('quiz').replaceChildren(
    el('p', { class: 'call', tabindex: '-1' }, `You got ${score} of ${Q.length}.`),
    el('dl', { class: 'given' }, el('dt', {}, 'Plain prompt'), el('dd', {}, `${right('plain')} of ${n}, over three runs`), el('dt', {}, 'Spot'), el('dd', {}, `${right('final')} of ${n}, over three runs`)),
    el('p', { class: 'small' }, `These five are hard ones: each was missed by at least one system, so the scores here are not typical. Across all 37 searches, the plain prompt got ${D.unguided.right} of ${D.unguided.of} and Spot ${D.spot.right}.`),
    el('div', { class: 'chips' }, el('a', { class: 'btn', href: '#held-out' }, 'Did it hold up on new cases?'), el('button', { type: 'button', class: 'btn quiet', onclick: () => { at = score = 0; ask(true); } }, 'Try again')));
  $('quiz').querySelector('.call').focus({ preventScroll: true });
}
ask();
