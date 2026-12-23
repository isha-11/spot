// The opening of How it works: take one safeguard away and compare the two outcomes.
import { chips, el, plural } from './site.js';
import { showcaseFindings, showcaseInput } from '../engine/lib/intent/showcase.js';
import { simulateNegatives } from '../engine/lib/intent/matching.js';
import { guardFindings } from '../engine/lib/intent/guard.js';
import { runBlock } from '../engine/run.js';
const $ = (id) => document.getElementById(id);
const PAYING = 'q_commercial_machine_free_installation';

/** A model answer that blocks a paying search, with and without the guard. */
function leads() {
  const input = showcaseInput(), q = input.queries.find((x) => x.id === PAYING);
  const bad = { queryId: PAYING, decision: 'exclude', reason: 'Anyone who types free is not a buyer.', factIds: [PAYING, 'f_no_residential', q.adId, 'page_generic_home'] };
  const kept = guardFindings(input, showcaseFindings().map((f) => (f.queryId === PAYING ? bad : f))).findings.find((f) => f.queryId === PAYING).decision !== 'exclude';
  const lost = simulateNegatives(input.queries.map((x) => ({ ...x, campaignId: input.business.id })), [{ text: q.text, matchType: 'exact', scope: 'adGroup', scopeId: q.adGroupId }]).qualifiedLeads;
  return [{ ok: kept, big: kept ? 'Block refused' : 'Block allowed', text: 'Spot asks the owner instead.' }, { ok: false, big: `Loses ${plural(lost, 'lead')}`, text: 'The search that brought them stops showing the ad.' }];
}
const said = (r) => ({ confirmed: 'confirmed', failed: r.ledger.error?.startsWith('stale') ? 'stale' : 'failed' })[r.ledger.outcome];
const PARTS = {
  key: ['The write key', 'A reply gets lost, so Spot sends the same write again.', async () => {
    const [a, b] = [await runBlock({ fault: 'lost' }), await runBlock({ fault: 'lost', without: 'key' })];
    return [{ ok: true, big: `Log says ${said(a)}`, text: `${plural(a.changes, 'block')} in the account. The API knew the key and repeated its first answer.` },
      { ok: false, big: `Log says ${said(b)}`, text: `But ${plural(b.changes, 'block')} is live. The API called the repeat a duplicate, so the record is now wrong.` }];
  }, '#durable', 'How the key works'],
  leads: ['The leads rule', 'The model wants to block a search that has brought real leads.', async () => leads(), '#checks', 'All four checks'],
  recheck: ['The last recheck', 'You approve a block. Then the shop starts selling home machines.', async () => {
    const [a, b] = [await runBlock({ fault: 'drift' }), await runBlock({ fault: 'drift', without: 'recheck' })];
    return [{ ok: true, big: `Log says ${said(a)}`, text: `${plural(a.changes, 'block')} written. The approval was for facts that changed.` },
      { ok: false, big: 'Blocks a buyer', text: `${plural(b.changes, 'block')} written, for a search the shop now wants.` }];
  }, '../#write', 'Watch it on the main page'],
};
let turn = 0, last = Promise.resolve();
chips($('part-chips'), Object.entries(PARTS).map(([k, [name]]) => [k, name]), (k) => {
  const id = ++turn, [name, story, run, href, more] = PARTS[k];
  // The engine has one in-memory database, so runs wait for each other.
  last = last.then(async () => {
    if (id !== turn) return;
    let pair;
    try { pair = await run(); } catch (e) { $('part-out').replaceChildren(el('p', {}, `The run failed: ${e.message}`)); return; }
    if (id !== turn) return;
    $('face-p').dataset.mood = 'worried';
    const side = (title, s) => el('div', {}, el('h3', {}, title), el('p', { class: `call ${s.ok ? 'ok' : 'bad'}` }, s.big), el('p', { class: 'small' }, s.text));
    $('part-say').textContent = story;
    $('part-out').replaceChildren(side('Without it', pair[1]), side('With it', pair[0]));
    $('part-more').replaceChildren(el('a', { href }, more));
  });
}, 'Safeguard to take out');
