import { STATIC_DEMO } from '../../components/api';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TryButton } from '../../components/TryButton';
import { showcaseFindings, showcaseInput } from '../../lib/intent/showcase';
import { socialMetadata } from '../../lib/seo';
import s from '../../ui/styles/how-it-works.module.css';

export const metadata: Metadata = socialMetadata({
  title: 'How Spot works · Spot',
  description: 'Who Spot is for, what it reads, what it tells you, and how to try the practice demo.',
  path: '/how-it-works',
});

const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

const SECTIONS = [
  { id: 'who', label: 'Who it is for' },
  { id: 'examples', label: 'Examples' },
  { id: 'inout', label: 'In and out' },
  { id: 'checks', label: 'Checks' },
  { id: 'demo', label: 'Try the demo' },
  { id: 'compare', label: 'Alternatives' },
  { id: 'limits', label: 'Limits' },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className={s.section} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className={s.h2}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function HowItWorksPage() {
  const input = showcaseInput();
  const findings = showcaseFindings();
  const query = (id: string) => input.queries.find((q) => q.id === id)!;
  const fact = (id: string) => input.business.facts.find((f) => f.id === id)!.text;
  const ad = (id: string) => input.ads.find((a) => a.id === id)!;
  const page = (id: string) => input.pages.find((p) => p.id === id)!;

  const wrong = query('q_free_espresso_machine_home');
  const wrongAd = ad(wrong.adId);
  const wrongPage = page(wrongAd.pageId);
  const right = query('q_espresso_machine_financing');
  const rightAd = ad(right.adId);
  const rightPage = page(rightAd.pageId);
  const pageMentionsFinancing = /financ/i.test(rightPage.body);
  const freeInstall = query('q_commercial_machine_free_installation');
  const fresh = query('q_commercial_machine_lease');
  const refurb = query('q_refurbished_commercial_machine');

  const totalCents = input.queries.reduce((a, q) => a + q.costCents, 0);
  const blocked = findings.filter((f) => f.decision === 'exclude').map((f) => query(f.queryId));
  const blockedCents = blocked.reduce((a, q) => a + q.costCents, 0);
  const cycle = input.business.salesCycleDays;

  const stats = (q: typeof wrong) =>
    `${q.clicks} clicks · ${usd(q.costCents)} · ${q.qualifiedLeads} ${q.qualifiedLeads === 1 ? 'lead' : 'leads'}`;

  return (
    <div className={s.guide}>
      <header className={s.masthead}>
        <h1 className={s.title}>How Spot works</h1>
        <p className={s.dek}>
          Paid search means paying each time someone clicks your ad on a results page. Spot reviews the searches behind those
          clicks and tells you which were wasted, which are worth keeping, and which your page let down. It shows its evidence
          and changes nothing without your approval.
        </p>
        <div className={s.cta}>
          <TryButton label="Try the demo" />
          <p className={s.ctaNote}>
            Practice account only. Nothing to connect or upload. <Link href="/stories">Browse demo stories</Link>.
          </p>
        </div>
      </header>

      <div className={s.body}>
        <nav className={s.toc} aria-label="In this guide">
          <ol className={s.tocList}>
            {SECTIONS.map((x) => (
              <li key={x.id}>
                <a href={`#${x.id}`}>{x.label}</a>
              </li>
            ))}
          </ol>
        </nav>

        <article className={s.article}>
          <Section id="who" title="Who it is for">
            <div className={s.pair}>
              <div>
                <h3 className={s.h3}>Worth opening if</h3>
                <ul className={s.list}>
                  <li>You pay for search ads but are not an ads specialist.</li>
                  <li>You can say plainly what you sell, and what you do not.</li>
                  <li>Leads arrive slowly, so “no leads yet” is hard to read.</li>
                </ul>
              </div>
              <div>
                <h3 className={s.h3}>Skip it if</h3>
                <ul className={s.list}>
                  <li>You want bids, budgets, ad copy or pages changed. Spot changes none.</li>
                  <li>You want a savings forecast. Spot reports past spend only.</li>
                  <li>You want to connect a live account. This version runs on practice data.</li>
                </ul>
              </div>
            </div>
          </Section>

          <Section id="examples" title="Two examples from Northwind Coffee">
            <p className={s.lede}>
              Northwind sells commercial espresso machines in the United States. Follow two of its {input.queries.length} practice
              searches from what the customer typed to Spot’s answer.
            </p>
            <figure className={s.trace}>
              <figcaption className={s.traceCap}>
                <span className={s.tag}>Wrong search</span>
              </figcaption>
              <ol className={s.steps}>
                <li className={s.step}>
                  <p className={s.stepLabel}>Customer typed</p>
                  <p className={s.mono}>{wrong.text}</p>
                  <p className={s.stepNote}>{stats(wrong)}</p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>Ad</p>
                  <p className={s.stepHead}>{wrongAd.headline}</p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>Page</p>
                  <p className={s.stepHead}>{wrongPage.title}</p>
                </li>
                <li className={`${s.step} ${s.verdict}`}>
                  <p className={s.stepLabel}>Spot says</p>
                  <p className={s.stepHead}>Block</p>
                  <p className={s.stepNote}>{fact('f_no_residential')}</p>
                </li>
              </ol>
            </figure>
            <figure className={s.trace}>
              <figcaption className={s.traceCap}>
                <span className={`${s.tag} ${s.tagGreen}`}>Right search, wrong page</span>
              </figcaption>
              <ol className={s.steps}>
                <li className={s.step}>
                  <p className={s.stepLabel}>Customer typed</p>
                  <p className={s.mono}>{right.text}</p>
                  <p className={s.stepNote}>{stats(right)}</p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>Ad</p>
                  <p className={s.stepHead}>{rightAd.headline}</p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>Page</p>
                  <p className={s.stepHead}>{rightPage.title}</p>
                  <p className={s.stepNote}>{pageMentionsFinancing ? 'Mentions' : 'Never mentions'} financing.</p>
                </li>
                <li className={`${s.step} ${s.verdict} ${s.verdictGreen}`}>
                  <p className={s.stepLabel}>Spot says</p>
                  <p className={s.stepHead}>Fix the page</p>
                  <p className={s.stepNote}>A buyer, so do not block. Fix the page.</p>
                </li>
              </ol>
            </figure>
            <p className={s.aside}>
              Also: “{freeInstall.text}” stays, because the free thing is Northwind’s installation. “{refurb.text}” gets a
              question, because the facts never mention refurbished. “{fresh.text}” waits: {fresh.daysObserved} days of data
              against a {cycle}-day sales cycle.
            </p>
          </Section>

          <Section id="inout" title="What goes in, what comes out">
            <div className={s.pair}>
              <div>
                <h3 className={s.h3}>In</h3>
                <dl className={s.defs}>
                  <dt>Business facts</dt>
                  <dd>What you sell and do not, in your words, plus your sales cycle ({cycle} days for Northwind). Spot trusts only these.</dd>
                  <dt>Search metrics</dt>
                  <dd>Clicks, spend, qualified leads and days observed for each search.</dd>
                  <dt>Ads and pages</dt>
                  <dd>Each ad’s text and a saved snapshot of the page it opens, not the live site.</dd>
                </dl>
              </div>
              <div>
                <h3 className={s.h3}>Out: one answer per search</h3>
                <dl className={s.defs}>
                  <dt>Block</dt>
                  <dd>Wrong searcher, no leads so far. Proposes a negative keyword: a phrase your ads are told never to show for.</dd>
                  <dt>Keep</dt>
                  <dd>A real buyer, even if a word looks off.</dd>
                  <dt>Fix the page</dt>
                  <dd>Right searcher, but the ad or page lets them down. You fix it.</dd>
                  <dt>Ask the owner</dt>
                  <dd>Your facts do not say. Spot asks rather than guesses.</dd>
                  <dt>Wait</dt>
                  <dd>Too new for your sales cycle to judge.</dd>
                </dl>
              </div>
            </div>
          </Section>

          <Section id="checks" title="How Spot checks itself">
            <ul className={s.list}>
              <li>
                <b>Hard checks.</b> Fixed code compares each answer with your facts and numbers. A block with leads behind it, or
                with no cited evidence, does not pass.
              </li>
              <li>
                <b>A second look, only for unclear blocks.</b> When the code can’t tell from the wording whether a cited
                business fact rules out a search, the same model is asked again. It does not see its first answer, and it must
                quote your business fact. No quote, no block.
              </li>
              <li>
                <b>What it cannot do.</b> The second look cannot override the checks on qualified leads, on blocking other
                searches, or on approval. It is not proof: the same model can make the same mistake twice.
              </li>
              <li>
                <b>What you see.</b> You see the checked answer before you approve anything, and nothing reaches the account
                unless you approve. If Spot can’t verify why a search should be blocked, it does not block it. For Keep, Wait
                or Fix the page, when the citations are complete but some wording can’t be verified, Spot hides that wording
                and keeps the answer.
              </li>
            </ul>
          </Section>

          <Section id="demo" title="Try the demo">
            <p className={s.lede}>
              {STATIC_DEMO
                ? 'This version has no server. Prepared Northwind data runs in your browser, and your choices are saved in this browser only. Come back and “Try the demo” picks up where you left off. Nothing reaches a real ad account.'
                : 'Your first visit gives you a private copy of Northwind, tied to your browser. Come back and “Try the demo” reopens your latest review with your progress saved. Nothing reaches a real ad account.'}
            </p>
            <ol className={s.procedure}>
              <li>Press “Try the demo”. Searches are grouped under Block, Ask the owner, Fix the page, Wait and Keep.</li>
              <li>Under any search, press “View evidence and impact” to see its numbers and the facts, ad and page Spot cited.</li>
              <li>
                <b>Try “free”.</b> In the evidence for “{wrong.text}”, find “Preview a block” and change “Phrase to test” to{' '}
                <code>free</code>. It would also stop “{freeInstall.text}”, which brought {freeInstall.qualifiedLeads} qualified
                leads, so Spot proposes the exact search, not the word. A lead count above zero means you would have blocked
                people who became leads. Zero only means none did in this data.
              </li>
              {STATIC_DEMO ? (
                <>
                  <li>Press “Approve block” or “Reject”. Both are simulated in this browser only. Rejecting changes nothing.</li>
                  <li>Under Ask the owner, choose Yes or No for the refurbished question. This opens the next prepared review.</li>
                </>
              ) : (
                <>
                  <li>Press “Approve block” or “Reject”. A note box sits in the evidence panel. Rejecting changes nothing.</li>
                  <li>Under Ask the owner, answer the refurbished question and press “Answer and re-review”.</li>
                </>
              )}
            </ol>
            <details className={s.more}>
              <summary>What approving does</summary>
              <ul className={s.list}>
                <li>
                  It tells the ad platform not to show ads from “Commercial Espresso Machines” when someone searches exactly “
                  {wrong.text}”. Other wordings keep running. Spot cannot edit, pause, apply on its own or block more widely.
                </li>
                <li>
                  Just before writing, Spot rechecks that this block is still safe: still no leads, not already blocked, same
                  inputs as the review. If not, it is marked stale and nothing is written. Other approvals do not affect it.
                </li>
                {STATIC_DEMO ? (
                  <>
                    <li>In this walkthrough, the read-back and any “Confirmed” label are simulated in this browser only. No ad account exists and nothing was written.</li>
                    <li>
                      Your Yes or No choice opens the next prepared review. No model is called.
                      “Reset story” returns the story to its start.
                    </li>
                  </>
                ) : (
                  <>
                    <li>Spot then reads the account back. Only “Confirmed” means the change is there.</li>
                    <li>
                      Your answer (up to 500 characters) becomes a new business fact and starts a fresh review. That review calls a
                      model, so the public demo may cap it.
                    </li>
                  </>
                )}
              </ul>
            </details>
          </Section>

          <Section id="compare" title="Spot versus the alternatives">
            <div className={s.tableWrap}>
              <table className={s.table}>
                <caption className="sr-only">Four ways to review search terms</caption>
                <thead>
                  <tr>
                    <th scope="col">Approach</th>
                    <th scope="col">Does better</th>
                    <th scope="col">Falls short</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Search terms report and spreadsheet</th>
                    <td data-label="Does better">Free and familiar. You know your business best.</td>
                    <td data-label="Falls short">Slow. Shows cost, not the ad, page or your facts.</td>
                  </tr>
                  <tr>
                    <th scope="row">Platform rules</th>
                    <td data-label="Does better">Always on, good for simple triggers.</td>
                    <td data-label="Falls short">Mostly act on numbers. They do not read what you sell or the page unless you encode it.</td>
                  </tr>
                  <tr>
                    <th scope="row">Generic chatbot</th>
                    <td data-label="Does better">Flexible, and handles any pasted data.</td>
                    <td data-label="Falls short">By default no fixed answers, citations, block preview or approval. Results depend on your prompt.</td>
                  </tr>
                  <tr className={s.spotRow}>
                    <th scope="row">Spot</th>
                    <td data-label="Does better">Separates wrong searcher from wrong page, cites evidence, previews blocks, needs your approval.</td>
                    <td data-label="Falls short">Narrow. Relies on your facts. Exact blocks only. Practice data today.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Section>

          <Section id="limits" title="Limits">
            <div className={s.callout}>
              <p className={s.calloutFig}>
                {usd(blockedCents)} of {usd(totalCents)}
              </p>
              <p>
                That is what Northwind spent over 30 days on the {blocked.length} searches marked Block. It is past spend, not
                savings: the same people may not search again, and an exact block stops only that wording.
              </p>
            </div>
            <ul className={s.list}>
              <li>
                All data is synthetic. The benchmark is 20 development cases and 14 held-out cases, and one author wrote
                all the labels. It does not show how Spot does on a real account. <Link href="/evals">See the evaluations</Link>.
              </li>
              <li>Spot cannot touch bids, budgets, ad copy, pages or pausing.</li>
            </ul>
            <details className={s.more}>
              <summary>Technical limits</summary>
              <ul className={s.list}>
                <li>Checks confirm structure, such as ids, citations and grounded numbers. They cannot prove a reason is wise.</li>
                <li>Block previews approximate Google Ads matching rules, not Google’s own behaviour.</li>
                {STATIC_DEMO ? (
                  <li>This walkthrough is prepared data running in your browser. There is no sign-in and no server. Choices are simulated here and are not shared.</li>
                ) : (
                  <li>The ad account is a mock held in memory, so sandboxes can disappear. There is no sign-in, only a cookie.</li>
                )}
              </ul>
            </details>
          </Section>

          <footer className={s.closer}>
            <TryButton label="Try the demo" />
            <Link href="/evals" className={s.textLink}>
              Read the evaluations
            </Link>
          </footer>
        </article>
      </div>
    </div>
  );
}
