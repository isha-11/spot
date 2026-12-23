import { NAMES, chips, el, plural, usd } from './site.js';
import { demoStory } from '../engine/lib/intent/stories.js';
import { simulateNegatives } from '../engine/lib/intent/matching.js';
import { exclusionFor, guardFindings } from '../engine/lib/intent/guard.js';
const $ = (id) => document.getElementById(id);
const STORIES = {
  northpeak: { name: 'Northpeak Bags', text: 'Northpeak stopped selling laptop sleeves. Tablet sleeves still sell.', word: 'sleeve', best: 'exact' },
  coolbreeze: { name: 'CoolBreeze HVAC', text: 'CoolBreeze repairs broken air conditioners at any hour. It also finances new ones.', word: 'emergency', best: 'page' },
};
const text = (s, word) => s.split(new RegExp(`\\b(${word})\\b`, 'i')).map((p) => (p.toLowerCase() === word ? el('mark', {}, p) : p));

const pickShop = chips($('story-chips'), Object.entries(STORIES).map(([k, s]) => [k, s.name]), (key) => {
  const s = STORIES[key], { input, findings } = demoStory(key), result = guardFindings(input, findings), short = s.name.split(' ')[0];
  const rows = input.queries.map((q) => ({ ...q, campaignId: input.business.id }));
  const adOf = (q) => input.ads.find((a) => a.id === q.adId), pageOf = (q) => input.pages.find((p) => p.id === adOf(q).pageId);
  const wide = [...new Set(rows.map((q) => q.adGroupId))].map((scopeId) => ({ text: s.word, matchType: 'broad', scope: 'adGroup', scopeId }));
  const exact = result.findings.filter((f) => f.decision === 'exclude').map((f) => exclusionFor(input, f.queryId));
  const hurt = simulateNegatives(rows, wide), spots = simulateNegatives(rows, exact), first = rows[0];
  // Every number below comes from Spot's matching code or the account itself.
  const CALLS = {
    word: [`Block the word “${s.word}”`, `You lose ${plural(hurt.qualifiedLeads, 'lead')}.`, hurt.affectedIds.length > 1 ? 'The word is in both searches, and one of them brings in customers.' : 'The one search it stops brings in customers.'],
    ...(exact.length ? { exact: [`Block only “${exact[0].text}”`, spots.qualifiedLeads ? `You lose ${plural(spots.qualifiedLeads, 'lead')}.` : 'Right. You lose no leads.', `That search cost ${usd(first.costCents)} and brought none. The other one keeps running.`] } : {}),
    ...(s.best === 'page' ? { page: ['Fix where the ad goes', 'Right. The page is wrong, not the search.', 'A repair page already exists. Spot tells the owner to point the ad there, and blocks nothing.'] } : {}),
    leave: ['Leave everything alone', s.best === 'exact' ? `You already paid ${usd(first.costCents)} for nothing.` : 'People with a broken AC still land on a loan offer.', s.best === 'exact' ? `${plural(first.clicks, 'click')} for a product ${short} no longer sells, and the ad keeps showing.` : 'The search is right and the ad reaches them. The page is what lets them down.'],
  };
  $('st-p').textContent = s.text;
  $('face-s').dataset.mood = 'flat';
  $('st-two').replaceChildren(...rows.map((q) => el('li', {}, el('p', { class: 'big' }, text(q.text, s.word)), el('p', { class: 'nums' }, `${plural(q.clicks, 'click')}, ${usd(q.costCents)}, ${plural(q.qualifiedLeads, 'lead')}. Lands on “${pageOf(q).title}”.`))));
  $('st-out').replaceChildren(el('p', { class: 'soft' }, 'What do you do?'));
  $('why').hidden = true;
  chips($('st-calls'), Object.entries(CALLS).map(([k, [t]]) => [k, t]), (k) => {
    const ok = k === s.best, other = Object.keys(STORIES).find((x) => x !== key);
    $('face-s').dataset.mood = ok ? 'pleased' : 'stern';
    $('st-out').replaceChildren(el('p', { class: `call ${ok ? 'ok' : 'bad'}` }, CALLS[k][1]), el('p', {}, CALLS[k][2]), el('div', { class: 'chips' }, el('a', { class: 'btn', href: '#why' }, 'See Spot’s evidence'), ok ? el('button', { type: 'button', class: 'btn quiet', onclick: () => { pickShop(other); $('st-p').focus({ preventScroll: true }); } }, `Try ${STORIES[other].name}`) : null));
    $('why').hidden = false;
  }, 'Your call');

  $('st-trips').replaceChildren(...rows.map((q) => {
    const f = result.findings.find((x) => x.queryId === q.id), ad = adOf(q), page = pageOf(q);
    const paper = (t, ...kids) => el('article', { class: 'paper' }, el('h3', {}, t), ...kids);
    return el('div', { class: 'trip' },
      paper('Someone searched', el('p', { class: 'big' }, text(q.text, s.word)), el('p', { class: 'nums' }, `${plural(q.clicks, 'click')}, ${usd(q.costCents)}, ${plural(q.qualifiedLeads, 'lead')}`)),
      paper('They saw this ad', el('p', {}, el('b', {}, ad.headline)), el('p', {}, ad.description)),
      paper('They landed on this page', el('p', {}, el('b', {}, page.title)), el('p', {}, page.body)),
      paper(`What Spot knows about ${short}`, el('p', { class: 'soft used' }, 'The facts he used for this search:'), el('ul', {}, input.business.facts.filter((x) => f.factIds.includes(x.id)).map((x) => el('li', {}, x.text)))),
      el('div', { class: 'verdict' }, el('b', { class: `stamp ${f.decision}` }, NAMES[f.decision]), el('p', {}, f.reason)));
  }));
}, 'Businesses');
pickShop(STORIES[location.hash.slice(1)] ? location.hash.slice(1) : 'northpeak'); // old walkthrough links land on their own shop
