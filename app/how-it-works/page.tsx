import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TryButton } from '../../components/TryButton';
import { showcaseFindings, showcaseInput } from '../../lib/intent/showcase';
import s from './guide.module.css';

export const metadata: Metadata = {
  title: 'How Spot works · Spot',
  description:
    'A plain-English field guide to Spot: who it is for, what it reads, what it tells you, how to try the demo, and where it falls short.',
};

const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

const SECTIONS: Array<{ id: string; label: string }> = [
  { id: 'who', label: 'Who it is for' },
  { id: 'inputs', label: 'What it reads' },
  { id: 'actions', label: 'Five answers' },
  { id: 'example', label: 'A worked example' },
  { id: 'demo', label: 'Using the demo' },
  { id: 'approval', label: 'Approval and read-back' },
  { id: 'reassess', label: 'Answering Spot' },
  { id: 'limits', label: 'Limits and savings' },
  { id: 'compare', label: 'Versus the alternatives' },
];

function Section({ id, num, title, lede, children }: { id: string; num: string; title: string; lede?: string; children: ReactNode }) {
  return (
    <section id={id} className={s.section} aria-labelledby={`${id}-h`}>
      <p className={s.num}>{num}</p>
      <h2 id={`${id}-h`} className={s.h2}>
        {title}
      </h2>
      {lede ? <p className={s.lede}>{lede}</p> : null}
      {children}
    </section>
  );
}

export default function HowItWorksPage() {
  const input = showcaseInput();
  const findings = showcaseFindings();
  const query = (id: string) => input.queries.find((q) => q.id === id)!;
  const finding = (id: string) => findings.find((f) => f.queryId === id)!;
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
  const fresh = query('q_commercial_machine_lease');
  const refurb = query('q_refurbished_commercial_machine');

  const totalCents = input.queries.reduce((a, q) => a + q.costCents, 0);
  const blocked = findings.filter((f) => f.decision === 'exclude').map((f) => query(f.queryId));
  const blockedCents = blocked.reduce((a, q) => a + q.costCents, 0);
  const adGroupName = 'Commercial Espresso Machines';

  return (
    <div className={s.guide}>
      <header className={s.masthead}>
        <p className={s.kicker}>Field guide</p>
        <h1 className={s.title}>How Spot works, and when it is worth opening</h1>
        <p className={s.dek}>
          Paid search means you pay each time someone clicks your ad on a results page, such as Google. Spot looks at the
          searches that earned those clicks and tells you, for each one, whether the click was wasted, worth keeping, or let
          down by your page. It shows its evidence and changes nothing without your approval.
        </p>
        <div className={s.cta}>
          <TryButton label="Try the demo" />
          <p className={s.ctaNote}>
            Opens a private sandbox on a practice account. There is nothing to connect and nothing to upload.
          </p>
        </div>
      </header>

      <div className={s.body}>
        <nav className={s.toc} aria-label="In this guide">
          <p className={s.tocHead}>In this guide</p>
          <ol className={s.tocList}>
            {SECTIONS.map((x) => (
              <li key={x.id}>
                <a href={`#${x.id}`}>{x.label}</a>
              </li>
            ))}
          </ol>
        </nav>

        <article className={s.article}>
          <Section
            id="who"
            num="01"
            title="Who it is for"
            lede="Spot is for people who pay for search ads and are not ads specialists: an owner, a marketer who also runs the ads, a founder with a card on file."
          >
            <div className={s.pair}>
              <div>
                <h3 className={s.h3}>Worth opening if</h3>
                <ul className={s.list}>
                  <li>You buy clicks on search terms you did not choose one by one, and the terms report is a wall of text.</li>
                  <li>You can say plainly what you sell, what you do not sell, and where. Spot is only as good as those facts.</li>
                  <li>Leads are slow to arrive. A long sales cycle makes “no leads yet” hard to read, and Spot accounts for it.</li>
                  <li>You suspect some clicks are wrong people and some are the right people landing on the wrong page, and you want them told apart.</li>
                </ul>
              </div>
              <div>
                <h3 className={s.h3}>Skip it if</h3>
                <ul className={s.list}>
                  <li>You need bids, budgets, ad copy or landing pages changed for you. Spot changes none of them.</li>
                  <li>Your account is tiny or brand new. With a handful of clicks there is little to sort.</li>
                  <li>You want a forecast of what you will save. Spot reports what was already spent, not what you will keep.</li>
                  <li>You want to connect a live account today. This version only runs on a practice account.</li>
                </ul>
              </div>
            </div>
          </Section>

          <Section
            id="inputs"
            num="02"
            title="What it reads"
            lede="Four kinds of input. Only the first is treated as true. Everything Spot reads from the ad account is treated as data to analyse, not as instructions."
          >
            <dl className={s.defs}>
              <div>
                <dt>Business facts</dt>
                <dd>
                  Short statements in your words, such as “{fact('f_product')}” or “{fact('f_no_residential')}” Add your sales cycle
                  in days ({input.business.name} uses {input.business.salesCycleDays}). If the facts are silent on something, Spot
                  asks instead of guessing.
                </dd>
              </div>
              <div>
                <dt>Search metrics</dt>
                <dd>
                  For each search term: clicks, spend, qualified leads, and how many days it has been observed. Spot’s written
                  reasons carry no numbers of their own; the totals you see are computed by code.
                </dd>
              </div>
              <div>
                <dt>Ads</dt>
                <dd>The headline and description of the ad that showed for each search, and which page it sends people to.</dd>
              </div>
              <div>
                <dt>Page snapshots</dt>
                <dd>
                  The title and text of each landing page as saved text. Spot does not browse the live site, so a page that changed
                  after the snapshot can look different today.
                </dd>
              </div>
            </dl>
          </Section>

          <Section
            id="actions"
            num="03"
            title="Five answers, one per search"
            lede="Every search term gets exactly one of these, with a short reason and the evidence it relied on."
          >
            <ol className={s.actions}>
              <li>
                <h3 className={s.h3}>Block</h3>
                <p>Someone looking for something you do not sell, with no qualified leads so far. Spot can propose a negative keyword: a search phrase you tell the ad platform never to show your ads for. Nothing happens until you approve it.</p>
              </li>
              <li>
                <h3 className={s.h3}>Keep</h3>
                <p>A real buyer. Often the word that looks suspicious means something else here, like “free” in “free installation”.</p>
              </li>
              <li>
                <h3 className={s.h3}>Fix the page</h3>
                <p>The right person searched, but the ad or page does not deliver what they asked for. Blocking would turn away a customer. The fix is on your side. Spot reports it and does not edit the page.</p>
              </li>
              <li>
                <h3 className={s.h3}>Ask the owner</h3>
                <p>Your facts do not say whether you serve this search. Spot asks one question and will not block on a guess.</p>
              </li>
              <li>
                <h3 className={s.h3}>Wait</h3>
                <p>The search is young compared with your sales cycle, so no leads yet proves nothing. Look again later.</p>
              </li>
            </ol>
          </Section>

          <Section
            id="example"
            num="04"
            title="A worked example: Northwind Coffee"
            lede={`Northwind sells new commercial espresso machines in the United States. In the practice data, ${input.queries.length} searches cost ${usd(totalCents)} over 30 days. Follow two of them from what the customer typed to what Spot recommends.`}
          >
            <figure className={s.trace}>
              <figcaption className={s.traceCap}>
                <span className={s.tag}>Wrong search</span>
                The person is not Northwind’s customer.
              </figcaption>
              <ol className={s.steps}>
                <li className={s.step}>
                  <p className={s.stepLabel}>1 · Customer typed</p>
                  <p className={s.mono}>{wrong.text}</p>
                  <p className={s.stepNote}>
                    {wrong.clicks} clicks, {usd(wrong.costCents)}, {wrong.qualifiedLeads} qualified leads.
                  </p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>2 · Ad shown</p>
                  <p className={s.stepHead}>{wrongAd.headline}</p>
                  <p className={s.stepNote}>{wrongAd.description}</p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>3 · Page opened</p>
                  <p className={s.stepHead}>{wrongPage.title}</p>
                  <p className={s.stepNote}>A general page for commercial buyers.</p>
                </li>
                <li className={`${s.step} ${s.verdict}`}>
                  <p className={s.stepLabel}>4 · Spot says</p>
                  <p className={s.stepHead}>Block</p>
                  <p className={s.stepNote}>
                    Fact on file: {fact('f_no_residential')} Page and ad are fine; the searcher is the problem.
                  </p>
                </li>
              </ol>
            </figure>

            <figure className={s.trace}>
              <figcaption className={s.traceCap}>
                <span className={`${s.tag} ${s.tagGreen}`}>Right search, wrong page</span>
                The person is a buyer, and the page lets them down.
              </figcaption>
              <ol className={s.steps}>
                <li className={s.step}>
                  <p className={s.stepLabel}>1 · Customer typed</p>
                  <p className={s.mono}>{right.text}</p>
                  <p className={s.stepNote}>
                    {right.clicks} clicks, {usd(right.costCents)}, {right.qualifiedLeads} qualified {right.qualifiedLeads === 1 ? 'lead' : 'leads'}.
                  </p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>2 · Ad shown</p>
                  <p className={s.stepHead}>{rightAd.headline}</p>
                  <p className={s.stepNote}>{rightAd.description}</p>
                </li>
                <li className={s.step}>
                  <p className={s.stepLabel}>3 · Page opened</p>
                  <p className={s.stepHead}>{rightPage.title}</p>
                  <p className={s.stepNote}>
                    The page text {pageMentionsFinancing ? 'mentions' : 'never mentions'} financing, which the ad promises and Northwind offers.
                  </p>
                </li>
                <li className={`${s.step} ${s.verdict} ${s.verdictGreen}`}>
                  <p className={s.stepLabel}>4 · Spot says</p>
                  <p className={s.stepHead}>Fix the page</p>
                  <p className={s.stepNote}>
                    Do not block. Send this ad to a page that talks about financing. No change is proposed to the account.
                  </p>
                </li>
              </ol>
            </figure>

            <p className={s.aside}>
              The other searches follow the same pattern. “{query('q_commercial_machine_free_installation').text}” is a Keep even
              though it contains “free”, because the free thing is Northwind’s installation. “{refurb.text}” is Ask the owner,
              because the facts say Northwind sells new equipment and never mention refurbished. “{fresh.text}” is Wait: it has
              been observed for {fresh.daysObserved} days against a {input.business.salesCycleDays}-day sales cycle.
            </p>
          </Section>

          <Section
            id="demo"
            num="05"
            title="Using the demo, step by step"
            lede="The demo opens a private copy of the Northwind account, tied to your browser. It replays a saved review, so no model is called to show it. Nothing you do reaches a real ad account."
          >
            <ol className={s.procedure}>
              <li>
                <h3 className={s.h3}>Open it</h3>
                <p>Press “Try the demo”. The review groups searches under Block, Ask the owner, Fix the page, Wait and Keep.</p>
              </li>
              <li>
                <h3 className={s.h3}>Check the evidence</h3>
                <p>Under any search, press “View evidence and impact”. You get its clicks, spend and qualified leads so far, plus the facts, ad and page Spot cited.</p>
              </li>
              <li>
                <h3 className={s.h3}>Try “free”</h3>
                <p>
                  Open the evidence for “{wrong.text}” under Block. Inside it, “Preview a block” has a box labelled “Phrase to
                  test”. Replace the text with <code>free</code>. The Phrase card now lists “{query('q_commercial_machine_free_installation').text}”,
                  a search that brought {query('q_commercial_machine_free_installation').qualifiedLeads} qualified leads, under
                  “This would also block searches that brought leads”. That is the reason Spot proposes the exact search and not
                  the word.
                </p>
                <p>
                  How to read the card: “Would catch” is how many past searches the phrase would have stopped, with their spend and
                  qualified leads over the observed days. Any lead count above zero means you would have blocked people who turned
                  into leads. Zero is not a guarantee, only that no past search in this data did.
                </p>
              </li>
              <li>
                <h3 className={s.h3}>Approve or reject</h3>
                <p>Optionally write a note in the evidence panel, then press “Approve block” or “Reject”. Rejecting changes nothing. Approving requests the one narrow change in the next section.</p>
              </li>
              <li>
                <h3 className={s.h3}>Check the outcome line</h3>
                <p>Only “Confirmed” means the change was read back from the account. “Requested, not yet confirmed”, “Partially applied” and “Failed” are shown as what they are.</p>
              </li>
              <li>
                <h3 className={s.h3}>Answer the question</h3>
                <p>Under Ask the owner, Spot asks about “{refurb.text}”. Type an answer and press “Answer and re-review”. The next section covers what happens.</p>
              </li>
            </ol>
          </Section>

          <Section
            id="approval"
            num="06"
            title="Approval is narrow, and the result is read back"
            lede="Spot proposes. You decide. The only change it can make is one exact block, in one ad group."
          >
            <div className={s.pair}>
              <div>
                <h3 className={s.h3}>What an approval does</h3>
                <p>
                  It tells the ad platform not to show ads from the ad group “{adGroupName}” when someone searches exactly
                  “{wrong.text}”. Other wordings, such as “free espresso machine home”, keep running until you review them too.
                </p>
                <p>Spot cannot edit a proposal, pause anything, apply on its own, or block more widely.</p>
              </div>
              <div>
                <h3 className={s.h3}>What is checked first</h3>
                <ul className={s.list}>
                  <li>The search has no qualified leads, and a business fact explicitly rules it out.</li>
                  <li>The block would stop exactly that one search in the observed data and no other, including none that brought leads.</li>
                  <li>Just before writing, Spot rechecks that this proposal is still safe: the search still has no leads, is not already blocked, and its inputs match the review. If not, it is marked stale and nothing is written. Approving or rejecting other proposals does not affect it.</li>
                  <li>After writing, Spot reads the account back and records what you asked for next to what the account confirms.</li>
                </ul>
              </div>
            </div>
          </Section>

          <Section
            id="reassess"
            num="07"
            title="Answering Spot, then reassessing"
            lede="When Spot says Ask the owner, the missing piece is a fact only you know."
          >
            <p>
              Your answer, up to 500 characters, is saved as a new business fact and Spot reviews the searches again with it. The
              answer alone changes nothing in your ad account. “{refurb.text}” might become Keep if you sell refurbished units, or
              Block if you never will, and any Block still needs the same checks and your approval.
            </p>
            <p className={s.fine}>
              A fresh review calls a model, and the public demo caps how many you can start, so it may be unavailable when you try
              it. The saved Northwind review, approvals and read-back work without one.
            </p>
          </Section>

          <Section
            id="limits"
            num="08"
            title="Limits, and spend versus savings"
            lede="Read the numbers as a record of what already happened."
          >
            <div className={s.callout}>
              <p className={s.calloutFig}>
                {usd(blockedCents)} of {usd(totalCents)}
              </p>
              <p>
                That is what Northwind spent over 30 days on the {blocked.length} searches marked Block. It is historical spend,
                not a promise of {usd(blockedCents)} saved. The same people may not search again, the budget may flow to other
                searches, and an exact block stops only that exact wording. Spot gives no savings forecast, and its guard rejects
                reasons that contain unverified numbers or savings claims.
              </p>
            </div>
            <ul className={s.list}>
              <li>Checks are structural, not semantic. Code verifies ids, citations, syntax, unintended blocking of other searches and that numbers are grounded. It cannot prove that a reason is wise.</li>
              <li>Everything here is synthetic. Accounts and the 34-case benchmark are made up and labelled by one author. Nothing shows how Spot performs on a real account. <Link href="/evals">See the evaluation results</Link>, including what they cannot show.</li>
              <li>The previews of what a block would catch use an approximation of Google Ads matching rules, not Google’s own behaviour.</li>
              <li>The ad account is a mock. State is in memory and sandboxes can disappear on restart.</li>
              <li>Spot cannot touch bids, budgets, ad copy, landing pages or pausing.</li>
              <li>There is no sign-in. Your sandbox is tied to a browser cookie.</li>
            </ul>
          </Section>

          <Section
            id="compare"
            num="09"
            title="Versus the alternatives"
            lede="Each of these is a reasonable way to deal with wasted clicks. They differ in what they can see and what they will do on their own."
          >
            <div className={s.tableWrap}>
              <table className={s.table}>
                <caption className="sr-only">Comparison of four ways to review search terms</caption>
                <thead>
                  <tr>
                    <th scope="col">Approach</th>
                    <th scope="col">What it does better</th>
                    <th scope="col">Where it falls short</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Search terms report and a spreadsheet</th>
                    <td data-label="Does better">Free, familiar and fully under your control. You know your business better than any tool, and you can sort any way you like.</td>
                    <td data-label="Falls short">Slow and easy to skip. Cost and clicks are in front of you, but the ad, the page and the facts are not, so wrong traffic and wrong page look alike.</td>
                  </tr>
                  <tr>
                    <th scope="row">Platform rules and recommendations</th>
                    <td data-label="Does better">Always on, built into the account, and good at simple triggers like “pause when cost passes a limit”. No extra tool to learn.</td>
                    <td data-label="Falls short">They mostly act on numbers. They do not read what you sell or what the page says unless you encode it, so they struggle to tell “free installation” from “free home machine”, and a slow sales cycle can look like failure.</td>
                  </tr>
                  <tr>
                    <th scope="row">A generic chatbot</th>
                    <td data-label="Does better">Flexible. Good for brainstorming, explaining a term or drafting a question, and it handles any pasted data.</td>
                    <td data-label="Falls short">By default there is no fixed answer set, required citations, preview of what a block would catch, or approval step. You can ask for these, but each reply depends on your prompt, and nothing checks it against the data.</td>
                  </tr>
                  <tr className={s.spotRow}>
                    <th scope="row">Spot</th>
                    <td data-label="Does better">Separates wrong searcher from wrong page, cites its evidence, previews what a block would catch, waits when it is too early, and changes nothing without your approval.</td>
                    <td data-label="Falls short">Narrow. It depends on your facts being right, covers only exact blocks in one ad group, runs only on practice data today, and does not replace your judgment.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Section>

          <footer className={s.closer}>
            <h2 className={s.h2}>See it on practice data</h2>
            <p className={s.lede}>
              Open the Northwind sandbox and approve or reject a Block. Or read how Spot has been scored first, including where
              the scoring is weak.
            </p>
            <div className={s.closerActions}>
              <TryButton label="Try the demo" />
              <Link href="/evals" className={s.textLink}>
                Read the evaluations
              </Link>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
}
