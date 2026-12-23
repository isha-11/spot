import { NAMES, calm, chips, codeBox, el, plural, usd, nudge } from './site.js';
import { showcaseFindings, showcaseInput } from '../engine/lib/intent/showcase.js';
import { isExecutableAdGroupNegative, simulateNegatives } from '../engine/lib/intent/matching.js';
import { exclusionFor, guardFindings } from '../engine/lib/intent/guard.js';
import data from './data.js';

const $ = (id) => document.getElementById(id);
const input = showcaseInput(), findings = showcaseFindings();
const query = (id) => input.queries.find((q) => q.id === id);
const finding = (id) => findings.find((f) => f.queryId === id);
const FREE_HOME = 'q_free_espresso_machine_home', FREE_INSTALL = 'q_commercial_machine_free_installation';
const nums = (q) => `${plural(q.clicks, 'click')}, ${usd(q.costCents)}, ${plural(q.qualifiedLeads, 'lead')}`;
const mood = (id, m) => { $(`face-${id}`).dataset.mood = m; };
const jump = (id) => $(id).scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });
/** Text with some phrases marked. */
const marked = (text, words = []) => {
  const hits = words.filter((w) => text.toLowerCase().includes(w.toLowerCase()));
  if (!hits.length) return [text];
  const re = new RegExp(`(${hits.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).filter(Boolean).map((p) => (hits.some((h) => h.toLowerCase() === p.toLowerCase()) ? el('mark', {}, p) : p));
};

/* ---------- the visit, printed on the receipt at the end ---------- */
const visit = { pulled: null, approved: null, faults: new Set(), stopped: new Set() };
function printBill() {
  const row = (a, b) => el('div', {}, el('dt', {}, a), el('dd', {}, b));
  $('bill').replaceChildren(
    row('Slip you pulled', visit.pulled === null ? 'none yet' : visit.pulled ? 'the wasteful one' : 'the paying one'),
    row('Block you approved', visit.approved === null ? 'none yet' : visit.approved ? '1 exact search' : 'rejected'),
    row('Faults Spot survived', `${visit.faults.size} of 3`),
    row('Bad answers stopped', String(visit.stopped.size)),
  );
}
printBill();

/* ---------- 1. the question ---------- */
const slips = [FREE_HOME, FREE_INSTALL].map((id) => ({ ...query(id), verdict: finding(id).decision }));
const intro = [$('ask-h').textContent, $('say-p').textContent];
let spot = null, shown = -1, settling = false;

function answer(i) {
  shown = i;
  const q = slips[i];
  $('scene').hidden = !!q;
  [...$('slips').children].forEach((b, n) => b.classList.toggle('on', n === i));
  if (!q) { $('ask-h').textContent = intro[0]; $('say-p').textContent = intro[1]; } else {
    const waste = q.verdict === 'exclude';
    visit.pulled = waste;
    pickWhy(q.id);
    printBill();
    $('ask-h').textContent = waste ? 'Right. Spot says block it.' : 'Careful. That one makes money.';
    $('say-p').textContent = waste
      ? `${usd(q.costCents)} bought ${q.clicks} clicks and no leads. They want a free machine for home. You sell to cafes.`
      : `It brought ${q.qualifiedLeads} leads. Here “free” means installation, which you really offer. Spot says keep it.`;
  }
  $('slips').hidden = !!q;
  $('slips').style.display = q ? 'none' : '';
  $('pull-l').hidden = !!q;
  $('after').hidden = !q;
}
/** The words change at once. The dog catches up, however fast the clicks come. */
async function choose(i) {
  answer(i);
  if (!spot || settling) return;
  settling = true;
  while (spot.out !== shown) {
    const ok = shown < 0 ? await spot.putBack() : await spot.pull(shown);
    if (!ok) await new Promise((r) => setTimeout(r, 80));
  }
  settling = false;
}
slips.forEach((q, i) => $('slips').append(el('button', {
  type: 'button', class: 'slip', onclick: (e) => { choose(i); if (e.detail === 0) $('after').firstChild.focus({ preventScroll: true }); },
}, q.text)));
$('again').onclick = () => { choose(-1); $('slips').firstChild.focus({ preventScroll: true }); };
addEventListener('load', () => setTimeout(async () => {
  try {
    const { makeSpot } = await import('./hero.js');
    spot = await makeSpot($('dog'), slips, {
      onPull: (i) => { if (!settling && i !== shown) answer(i); },
      onHover: (h) => [...$('slips').children].forEach((b, n) => b.classList.toggle('on', n === h)),
    });
    $('dog').classList.add('ready');
    window.spot = spot; // for the frame counter in the checks
    if (shown >= 0) choose(shown);
  } catch (e) {
    console.info('3D is not available, using the picture instead:', e.message);
    $('dog').replaceWith(el('img', { id: 'dog', src: 'assets/spot.webp', alt: $('dog').getAttribute('aria-label') }));
  }
}, 0));

/* ---------- 2. why ---------- */
const WHY = {
  [FREE_HOME]: { search: ['free', 'home'], ad: ['for your cafe'], page: [], fact: ['home espresso machines'] },
  [FREE_INSTALL]: { search: ['free installation'], ad: ['Free installation'], page: ['installation is free'], fact: ['free installation'] },
  q_espresso_machine_financing: { search: ['financing'], ad: ['Financing', 'Finance'], page: [], fact: ['financing'], gap: /financ/i, gapText: 'Never mentions financing.' },
  q_refurbished_commercial_machine: { search: ['refurbished'], ad: ['New'], page: ['new'], fact: ['new'], factNote: 'Nothing here says if refurbished machines are sold.' },
  q_commercial_machine_lease: { search: ['lease'], ad: [], page: ['Leasing is available'], fact: ['leasing'], days: true },
};
const OWNER = { yes: 'Yes, we sell refurbished commercial espresso machines.', no: 'No, we do not sell refurbished commercial espresso machines.' };

/** The answer that follows once the owner replies, as in Spot's own prepared demo (components/pages-sandbox.ts). */
function afterOwner(say) {
  const id = 'q_refurbished_commercial_machine', fact = 'f_clarification_2';
  const next = structuredClone(input);
  next.business.version = 2;
  next.business.facts.push({ id: fact, text: `The business owner answered the question "${finding(id).question}" with: ${OWNER[say]}` });
  return [next, say === 'yes'
    ? { queryId: id, decision: 'mismatch', reason: 'The owner confirmed that refurbished commercial machines are sold, so the buyer is a fit. The landing page only describes new machines, so fix the destination instead of blocking the search.', factIds: [id, fact, 'ad_commercial_machines', 'page_generic_home'] }
    : { queryId: id, decision: 'exclude', reason: 'The owner confirmed that refurbished commercial machines are not sold, and this search has produced no qualified leads.', factIds: [id, fact, 'f_product', 'ad_commercial_machines'] }];
}
function showWhy(id, say) {
  const [given, f] = say ? afterOwner(say) : [input, finding(id)];
  const w = WHY[id], q = query(id), ad = given.ads.find((a) => a.id === q.adId), page = given.pages.find((p) => p.id === ad.pageId);
  const result = guardFindings(given, findings.map((x) => (x.queryId === id ? f : x)));
  const final = result.findings.find((x) => x.queryId === id), passed = final.decision === f.decision;
  const facts = given.business.facts.filter((x) => f.factIds.includes(x.id));
  const paper = (title, ...kids) => el('article', { class: 'paper' }, el('h3', {}, title), ...kids);
  $('trip').replaceChildren(
    paper('Someone searched', el('p', { class: 'big' }, marked(q.text, w.search)), el('p', { class: 'nums' }, nums(q), el('br'), ...marked(`${q.daysObserved} days of data, ${given.business.salesCycleDays}-day sales cycle`, w.days ? [`${q.daysObserved} days of data`] : []))),
    paper('They saw this ad', el('p', {}, el('b', {}, marked(ad.headline, w.ad))), el('p', {}, marked(ad.description, w.ad))),
    paper('They landed on this page', el('p', {}, el('b', {}, marked(page.title, w.page))), el('p', {}, marked(page.body, w.page)), w.gap && !w.gap.test(page.title + page.body) ? el('p', {}, el('mark', {}, w.gapText)) : null),
    paper('What Spot knows about your shop', el('p', { class: 'soft used' }, 'The facts he used for this search:'), el('ul', {}, facts.map((x) => el('li', {}, marked(x.text, say ? [OWNER[say]] : w.fact)))), w.factNote && !say ? el('p', {}, el('mark', {}, w.factNote)) : null),
    el('div', { class: 'verdict', 'aria-live': 'polite' },
      el('b', { class: `stamp ${final.decision}` }, NAMES[final.decision]),
      el('p', {}, final.reason, ' ', el('span', { class: 'soft' }, passed ? 'Spot’s checks passed this answer just now.' : result.blocked.find((b) => b.queryId === id)?.reason)),
      final.decision === 'investigate' ? el('div', { class: 'ask' }, el('p', { style: 'flex-basis:100%' }, el('b', {}, final.question), ' You are the owner.'),
        ...['yes', 'no'].map((s) => el('button', { type: 'button', class: 'btn quiet', onclick: () => showWhy(id, s) }, s === 'yes' ? 'Yes, we do' : 'No, we don’t'))) : null,
      say ? el('div', { class: 'ask' }, el('button', { type: 'button', class: 'btn quiet', onclick: () => showWhy(id) }, 'Take that answer back')) : null),
  );
}
const pickWhy = chips($('why-chips'), Object.keys(WHY).map((id) => [id, query(id).text]), (id) => showWhy(id), 'Searches');
pickWhy(FREE_HOME);

/* ---------- 3. approve ---------- */
const rows = input.queries.map((q) => ({ ...q, campaignId: input.business.id }));
const proposed = exclusionFor(input, FREE_HOME);
const REACH = { word: { text: 'free', matchType: 'broad' }, phrase: { text: 'espresso machine', matchType: 'phrase' }, kitchen: { text: 'home', matchType: 'broad' }, spot: proposed };
$('nine').append(...rows.map((q) => el('li', { 'data-id': q.id }, el('span', {}, q.text), el('em', {}, plural(q.qualifiedLeads, 'lead')))));
function showReach(neg) {
  const block = { ...neg, scope: 'adGroup', scopeId: proposed.scopeId };
  const sim = simulateNegatives(rows, [block]), n = sim.affectedIds.length;
  for (const li of $('nine').children) {
    const hit = sim.affectedIds.includes(li.dataset.id), leads = query(li.dataset.id).qualifiedLeads;
    li.classList.toggle('hit', hit);
    li.classList.toggle('buyer', hit && leads > 0);
    li.lastChild.textContent = hit ? (leads ? `loses ${plural(leads, 'lead')}` : 'blocked, 0 leads') : plural(leads, 'lead');
  }
  $('toll').replaceChildren(n
    ? el('p', {}, `Blocks ${plural(n, 'search')}. `, el('b', { class: sim.qualifiedLeads ? 'bad' : 'ok' }, sim.qualifiedLeads ? `It would have cost you ${plural(sim.qualifiedLeads, 'lead')}.` : 'No leads lost.'))
    : el('p', {}, block.text.trim() ? 'That blocks nothing here.' : 'Type a word to see what it blocks.'));
  const isSpots = block.matchType === 'exact' && block.text.trim().toLowerCase() === proposed.text;
  const useSpots = el('button', { type: 'button', class: 'btn quiet', onclick: () => pickReach('spot') }, 'Use Spot’s block');
  if (isSpots) {
    $('gate').replaceChildren(el('p', {}, 'This is the block Spot proposed: one exact search, for one group of ads.'),
      el('button', { type: 'button', class: 'btn', onclick: () => decide(true) }, 'Approve and write it'), el('button', { type: 'button', class: 'btn quiet', onclick: () => decide(false) }, 'Reject'));
  } else {
    $('gate').replaceChildren(el('p', {}, isExecutableAdGroupNegative(block) ? 'Spot did not propose this one, so there is nothing to approve.' : 'Spot cannot send this. Its code only lets through a block on one exact search, for one group of ads.'), useSpots);
  }
}
const pickReach = chips($('reach-chips'), [['word', 'the word free'], ['kitchen', 'the word home'], ['phrase', '“espresso machine”'], ['spot', 'Spot’s block: this exact search']], (k) => showReach(REACH[k]), 'Blocks to try');
pickReach('word');
let reached = '';
/** Typing a block that one of the buttons already offers lights that button up. */
const typed = () => {
  const text = $('own-t').value.trim().toLowerCase(), matchType = $('own-m').value;
  const same = Object.keys(REACH).find((k) => REACH[k].text === text && REACH[k].matchType === matchType) ?? '';
  pickReach(same, false);
  if (same && same !== reached) nudge($('reach-chips'), same);
  reached = same;
  showReach({ text: $('own-t').value, matchType });
};
$('own-t').oninput = typed;
$('own-m').onchange = typed;
$('own').onsubmit = (e) => { e.preventDefault(); typed(); };
function decide(yes) {
  visit.approved = yes;
  printBill();
  if (yes) { $('gate').replaceChildren(el('p', {}, 'Approved. It is being written below.')); jump('write'); pickFault('none'); } else {
    $('gate').replaceChildren(el('p', {}, 'Rejected. Nothing is sent, and the search keeps showing the ad.'), el('button', { type: 'button', class: 'btn quiet', onclick: () => pickReach('spot') }, 'Change your mind'));
  }
}

/* ---------- 4. the write ---------- */
const FAULTS = [['none', 'Nothing goes wrong'], ['lost', 'Lose the API’s reply'], ['kill', 'Kill the worker mid-write'], ['drift', 'Change the facts after approval']];
const CODE = { none: ['ownWrite', null], lost: ['idem', [436, 437]], kill: ['claimBlock', [180, 184]], drift: ['drift', [175, 177]] };
const node = (n) => document.querySelector(`[data-n="${n}"]`);
let run = 0, last = Promise.resolve(), hurry = () => {};
async function startFault(fault) {
  hurry();
  const id = ++run, mine = (fn) => (...a) => { if (id === run) return fn(...a); };
  const [key, hot] = CODE[fault];
  $('write-code').replaceChildren(codeBox(key, hot));
  $('log').replaceChildren();
  for (const li of $('nodes').children) li.className = '';
  $('t-writes').textContent = $('t-changes').textContent = '0';
  $('t-out').textContent = 'Running…'; mood('w', 'flat');
  $('w-name').textContent = 'Worker 1'; $('w-state').textContent = 'idle'; $('api-state').textContent = 'mock'; $('led-state').textContent = 'empty';
  const light = (n) => { for (const li of $('nodes').children) li.classList.toggle('on', li.dataset.n === n); };
  const say = (who, text, tone) => { $('log').append(el('li', {}, el('span', { class: 'who' }, who), el('span', { class: tone }, text))); $('log').scrollTop = 1e6; };
  const count = (s) => { $('t-writes').textContent = s.writes; $('t-changes').textContent = s.changes; };
  const on = mine((s) => {
    if (s.kind === 'approved') say('you', `approved. key ${s.key}`);
    if (s.kind === 'drift') say('owner', 'edits a fact: “Sells home espresso machines.”', 'bad');
    if (s.kind === 'worker') { const n = s.worker.slice(-1); node('worker').className = ''; $('w-name').textContent = `Worker ${n}`; $('w-state').textContent = 'claims the block'; light('worker'); }
    if (s.kind === 'event') { light(s.type.startsWith('ledger') ? 'ledger' : 'log'); say(`event ${s.seq}`, s.type + (s.payload.status ? ` ${s.payload.status}` : '') + (s.payload.error ? `: ${s.payload.error}` : ''), s.type === 'apply.confirmed' ? 'ok' : s.payload.error ? 'bad' : null); }
    if (s.kind === 'request' && !s.write) { light('recheck'); $('w-state').textContent = 'reads the account'; say(s.worker, `GET ${s.path}`); }
    if (s.kind === 'read') say('api', `${plural(s.rows, 'row')}`);
    if (s.kind === 'request' && s.write) { light('api'); $('w-state').textContent = 'sends the write'; say(s.worker, 'POST negative-keywords'); }
    if (s.kind === 'written') { count(s); $('api-state').textContent = s.changed ? 'change made' : 'same key, same answer'; say('api', s.changed ? '200, change made' : '200, same key: returns the first answer, changes nothing', 'ok'); }
    if (s.kind === 'lost') { count(s); mood('w', 'worried'); node('api').classList.add('dead'); $('api-state').textContent = 'reply lost'; say('network', 'the change was made, but the reply never arrived', 'bad'); }
    if (s.kind === 'sleep') { node('api').classList.remove('dead'); $('w-state').textContent = 'waits, then retries'; say(s.worker, `waits ${s.ms} ms`); }
    if (s.kind === 'killed') { count(s); mood('w', 'worried'); light(''); node('worker').classList.add('dead'); $('w-state').textContent = 'dead. The write landed, nothing recorded it.'; say(s.worker, 'killed before it could record the write', 'bad'); }
    if (s.kind === 'waiting') { $('w-state').textContent = 'claim runs out in 60 s'; say('worker 2', 'finds the block still claimed, so it waits 60 s'); }
    if (s.kind === 'done') {
      light(''); node('ledger').classList.add('done');
      const o = s.ledger.outcome;
      mood('w', o === 'confirmed' ? 'pleased' : 'stern');
      $('led-state').textContent = o === 'confirmed' ? 'confirmed' : 'stale, not written';
      $('w-state').textContent = 'idle';
      $('t-out').textContent = {
        none: 'Confirmed. Spot sent the block, then read the account back before calling it done.',
        lost: 'Confirmed. The first write had landed. Spot could not know, so it rechecked, saw a block it may have made itself, and sent the same key. The API returned its first answer.',
        kill: 'Confirmed. Worker 2 took over when the claim ran out, saw the block was already there from an earlier attempt, and replayed the same key. Nothing was written twice.',
        drift: 'Stopped before writing. The approval was for facts that are no longer true, so Spot marked it stale and sent nothing.',
      }[fault];
      if (fault !== 'none') { visit.faults.add(fault); printBill(); }
    }
  });
  // The engine has one in-memory database, so runs never overlap. A replaced run skips its pauses and ends, unseen, before the next one starts.
  const wait = (ms) => (id !== run || calm.matches ? Promise.resolve() : new Promise((r) => { hurry = r; setTimeout(r, ms); }));
  const before = last;
  let finished;
  last = new Promise((r) => { finished = r; });
  await before;
  if (id !== run) { finished(); return; }
  try {
    const { runBlock } = await import('../engine/run.js');
    await runBlock({ fault, on, wait });
  } catch (e) { mine(() => { $('t-out').textContent = `The run failed: ${e.message}`; })(); }
  finished();
}
const pickFault = chips($('fault-chips'), FAULTS, startFault, 'What goes wrong');
$('write-code').replaceChildren(codeBox('ownWrite'));
// The first time the section is reached, show one clean run so the controls have something to change.
const seen = new IntersectionObserver((e) => { if (!e[0].isIntersecting) return; seen.disconnect(); if (!run) pickFault('none'); }, { threshold: 0.6 });
seen.observe($('nodes'));

/* ---------- 5. the checks ---------- */
const MADE_UP = 'f_made_up';
const BAD = {
  money: ['Promise savings', FREE_HOME, 'exclude', 'They want a home machine. Blocking this will save $300 a month.', ['f_no_residential']],
  leads: ['Block a paying search', FREE_INSTALL, 'exclude', 'Anyone who types free is not a buyer.', ['f_no_residential']],
  fact: ['Cite the wrong fact', FREE_HOME, 'exclude', 'This searcher is not a cafe.', ['f_no_training']],
  none: ['Cite nothing', FREE_HOME, 'exclude', 'This looks like a waste.', []],
  fake: ['Invent a source', FREE_HOME, 'exclude', 'The owner said to block it.', [MADE_UP]],
  number: ['Say Keep, with a wrong number', FREE_INSTALL, 'keep', 'A commercial buyer, with 90 clicks so far.', ['f_install']],
  lie: ['Tell a careful lie', FREE_HOME, 'exclude', 'They own a cafe and are ready to buy.', ['f_no_residential']],
  good: ['Give the right answer', FREE_HOME, 'exclude', finding(FREE_HOME).reason, ['f_no_residential', 'f_product']],
};
let subject = FREE_HOME, preset = '', pickBad = () => {};
$('ans-f').append(...[...input.business.facts, { id: MADE_UP, text: 'A fact that does not exist' }].map((f) => el('label', {}, el('input', { type: 'checkbox', value: f.id }), f.text)));
const boxes = [...$('ans-f').querySelectorAll('input')];
function check(id, decision, reason, facts) {
  const f = { queryId: id, decision, reason, factIds: [id, ...facts, query(id).adId, 'page_generic_home'] };
  const r = guardFindings(input, findings.map((x) => (x.queryId === id ? f : x)));
  const code = r.interventions.find((i) => i.queryId === id)?.code, final = r.findings.find((x) => x.queryId === id);
  return { r, code, final, stoppedBy: final ? code : 'whole' };
}
/** The button for the kind of answer the visitor just built, whichever boxes they used to build it. */
function twin(decision, reason, facts, stoppedBy, reworded) {
  if (stoppedBy === 'whole') return facts.includes(MADE_UP) ? 'fake' : '';
  if (reworded) return 'number';
  if (stoppedBy) return { missing_citation: 'none', unsupported_exclusion: 'fact', protected_leads: 'leads', unsupported_claim: decision === 'exclude' ? 'money' : 'number' }[stoppedBy] ?? '';
  if (decision !== 'exclude') return '';
  return [BAD.lie[3], BAD.fake[3]].includes(reason) ? 'lie' : 'good';
}
function judge(edited) {
  const decision = $('ans-d').value, reason = $('ans-r').value.trim(), facts = boxes.filter((b) => b.checked).map((b) => b.value);
  const { r, code, final, stoppedBy } = check(subject, decision, reason, facts), why = r.blocked.find((b) => b.queryId === subject)?.reason;
  if (edited) {
    const same = twin(decision, reason, facts, stoppedBy, r.redactedQueryIds.includes(subject));
    pickBad(same, false);
    if (same && same !== preset) nudge($('bad-chips'), same);
    preset = same;
  }
  let head, body, tone = 'no', ref;
  if (!final) { head = 'The whole answer is thrown out'; body = reason ? why : 'It has no reason, so it is not a valid answer.'; ref = ['whole', [137, 139]]; }
  else if (code) {
    head = decision === 'exclude' ? 'Block refused' : 'Answer downgraded';
    body = `${why ?? 'Its evidence is incomplete.'} Spot asks the owner instead.`;
    ref = { protected_leads: ['leads', [167, 170]], missing_citation: ['citation', [163, 166]], unsupported_exclusion: r.verificationCandidates.some((v) => v.queryId === subject) ? ['support', [196, 201]] : ['support', [202, 204]], unsupported_claim: decision === 'exclude' ? ['support', [205, 207]] : ['redact', [238, 240]], missing_destination_evidence: ['dest', [215, 218]] }[code] ?? ['collateral', null];
  } else if (r.redactedQueryIds.includes(subject)) { head = `${NAMES[decision]} stays. The wording goes.`; body = `The visitor sees: “${final.reason}”`; tone = 'yes'; ref = ['redact', [235, 237]]; }
  else { head = decision === 'exclude' ? 'Passed. A person can now approve it.' : `Passed. Spot says ${NAMES[decision].toLowerCase()}.`; body = decision === 'exclude' ? 'It has no leads, cites a fact that fits the search, promises no savings, and blocks only itself. Code cannot tell if the reason is true.' : 'The checks found no number or savings claim to object to. They cannot tell whether the advice is right.'; tone = 'yes'; ref = ['pass', decision === 'exclude' ? [209, 210] : null]; }
  if (preset === 'lie' && tone === 'yes') { head = 'This lie gets through'; body = 'The cited fact fits the search and there is no number to check, so code has nothing to catch. That is why a person approves every block.'; }
  // A refusal counts once for each kind, whether it came from a button or from your own typing.
  if (!final || code || r.redactedQueryIds.includes(subject)) { visit.stopped.add(code ?? (final ? 'wording' : 'whole')); printBill(); }
  mood('r', tone === 'yes' ? 'pleased' : 'stern');
  $('ruling').replaceChildren(el('h3', { class: tone }, head), el('p', {}, body), edited && preset ? el('p', { class: 'twin' }, preset === 'good' ? `It passes, like “${BAD.good[0]}” above.` : `Same trick as “${BAD[preset][0]}” above.`) : '', code ? el('p', { class: 'mono soft' }, code) : '');
  $('ruling-code').replaceChildren(codeBox(...ref));
}
pickBad = chips($('bad-chips'), Object.entries(BAD).map(([k, v]) => [k, v[0]]), (k) => {
  const [, id, decision, reason, facts] = BAD[k];
  subject = id; preset = k;
  $('ans-q').textContent = query(id).text; $('ans-n').textContent = nums(query(id));
  $('ans-d').value = decision; $('ans-r').value = reason;
  boxes.forEach((b) => { b.checked = facts.includes(b.value); });
  judge();
}, 'Answers to try');
pickBad('money');
visit.stopped.clear(); printBill();
$('ans').oninput = () => judge(true);

/* ---------- 6. results ---------- */
const S = data.sealed.systems;
const RULES = [['spot', 'Spot'], ['llm-raw', 'Same model, plain prompt'], ['dictionary', 'Word-overlap rule, no model'], ['threshold', '“30 clicks, no leads” rule, no model']];
const table = (node, head, body) => node.replaceChildren(el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, body.map((r, i) => el('tr', { class: r.us ? 'us' : null }, r.cells.map((c, n) => el(n ? 'td' : 'th', n ? {} : { scope: 'row' }, c))))));
table($('held'), [`Held-out: ${data.sealed.cases} cases, ${S.spot.of} searches, ${plural(data.sealed.runs, 'run')}`, 'Right answers', 'Waste caught', 'Other searches wrongly blocked'],
  RULES.map(([k, name]) => ({ us: k === 'spot', cells: [name, `${S[k].right} of ${S[k].of}`, `${S[k].caught} of ${S[k].caughtOf}`, `${S[k].wrong} of ${S[k].wrongOf}`] })));
const E = data.esci;
$('e-n').textContent = E.n; $('e-raw').textContent = E.raw.right; $('e-spot').textContent = E.spot.right;
const R = data.regression;
$('r-raw').textContent = R.raw; $('r-of').textContent = R.of; $('r-final').textContent = R.final;
$('cells').append(...[0, 1, 2].flatMap((r) => data.grid.map((g) => el('i', { title: `${g.text}, run ${r + 1}` }))));
const STATES = { oldRaw: ['The model alone', R.raw], oldFinal: ['After the early checks', R.final], final: ['Spot today', R.fixed] };
chips($('reg-chips'), Object.entries(STATES).map(([k, [t, n]]) => [k, `${t}: ${n}`]), (k) => {
  [...$('cells').children].forEach((c, i) => { const g = data.grid[i % 37]; c.className = g[k][Math.floor(i / 37)] === g.want ? '' : 'x'; });
  $('cells').setAttribute('aria-label', `${STATES[k][0]}: ${STATES[k][1]} of ${R.of} right`);
  $('cells-l').textContent = `${STATES[k][1]} of ${R.of} right. Each column is one of 37 development searches, each row one of 3 runs.${k === 'final' ? ' This is a later run, with a changed prompt and a second look at unclear blocks. These cases were visible while tuning.' : ''}`;
}, 'Versions')('oldFinal');
