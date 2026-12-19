import Link from 'next/link';
import { ProofSequence } from '../components/ProofSequence';
import { ReceiptDemo } from '../components/ReceiptDemo';
import { RightCustomerWrongPage } from '../components/RightCustomerWrongPage';
import { TryButton } from '../components/TryButton';
import s from '../ui/styles/home.module.css';
import { StoryIcon } from '../ui/icons/StoryIcon';
import { STORIES } from './stories/stories';

export default function HomePage() {
  return (
    <div className={s.root} data-home>
      <section className={s.hero} aria-labelledby="hero-h">
        <div>
          <p className={s.eyebrow}>Spot · Search ad review</p>
          <h1 id="hero-h" className={s.title}>
            Right customer.
            <br />
            <span>Wrong page.</span>
          </h1>
        </div>
        <div className={s.heroSide}>
          <p className={s.sub}>
            A good search can still land on a page that never says what the ad promised. Spot follows the click from
            search to ad to page, then tells you whether to block, keep or fix.
          </p>
          <div className={s.cta}>
            <TryButton label="Try the demo" />
            <Link href="/how-it-works" className={s.ghost}>
              How it works
            </Link>
          </div>
        </div>
      </section>

      <section className={s.story} aria-label="Follow one search from click to page">
        <RightCustomerWrongPage />
      </section>

      <ReceiptDemo />
      <ProofSequence />

      <section className={s.pickWrap} aria-labelledby="pick-h">
        <h2 id="pick-h" className={s.pickH}>
          Now try it yourself.
        </h2>
        <p className={s.pickSub}>Pick a story. Fictional data, and nothing changes unless you approve it.</p>
        <ul className={s.picks}>
          {STORIES.map((story) => (
            <li key={story.id} className={s.pick}>
              <span className={s.pickIcon}>
                <StoryIcon id={story.id} size={30} />
              </span>
              <h3 className={s.pickName}>{story.name}</h3>
              <p className={s.pickTrade}>{story.trade}</p>
              <p className={s.pickHook}>{story.short}</p>
              <TryButton label={story.cta} story={story.id} />
            </li>
          ))}
        </ul>

        <details className={s.script}>
          <summary>Demo script: a 60-second path</summary>
          <ol>
            <li>Pick Northwind Coffee and open the <strong>Ask the owner</strong> item.</li>
            <li>Answer <strong>No</strong> for refurbished machines.</li>
            <li>Click <strong>Go to this search</strong>, then <strong>View evidence and impact</strong>.</li>
            <li>In <strong>Preview a block</strong>, enter <code>free</code> in <strong>Phrase to test</strong>. It also catches the free installation leads.</li>
            <li>Click <strong>Approve block</strong> on the refurbished search to see the simulated confirmation.</li>
          </ol>
        </details>
      </section>
    </div>
  );
}
