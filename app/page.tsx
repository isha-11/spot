import Link from 'next/link';
import { AuditReplay } from '../components/AuditReplay';
import { CodeExcerpts } from '../components/CodeExcerpts';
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
            Should you block the search or fix the landing page? Spot compares what people searched for,
            what your ad promised and what they found after the click.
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

      <section className={s.pickWrap} aria-labelledby="pick-h">
        <h2 id="pick-h" className={s.pickH}>
          Review an ad account.
        </h2>
        <p className={s.pickSub}>
          {process.env.NEXT_PUBLIC_SPOT_STATIC === '1'
            ? 'These fictional accounts run in your browser.'
            : 'These accounts are fictional.'}{' '}
          Each block needs your approval and applies to one exact search in one ad group.
        </p>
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
      </section>
      <ProofSequence />
      <div className={s.signpost}>
        <p className={s.eyebrow}>Under the hood</p>
        <p className={s.signpostText}>
          The rest of this page is for engineers: the execution trace behind one decision, and three places where code
          refuses the model.
        </p>
      </div>
      <AuditReplay />
      <CodeExcerpts />
    </div>
  );
}
