import type { Metadata } from 'next';
import Link from 'next/link';
import type { Decision } from '../../lib/intent/contracts';
import { VERDICT, VERDICT_MEANING } from '../../components/verdicts';
import s from './how.module.css';

export const metadata: Metadata = { title: 'How Spot works' };

const ORDER: Decision[] = ['exclude', 'keep', 'mismatch', 'investigate', 'wait'];

export default function HowItWorksPage() {
  return (
    <div className={s.wrap}>
      <p className={s.eyebrow}>How it works</p>
      <h1 className={s.title}>Every click costs money. Spot checks whether it should.</h1>
      <p className={s.lede}>
        In pay per click advertising, you are charged when someone clicks your ad, even if they were never going to buy.
        An account can run thousands of different searches, and the wasteful ones hide among the good ones.
      </p>

      <h2 className={s.h2}>What Spot compares</h2>
      <ol className={s.list}>
        <li>
          <strong>The search.</strong> The words the person typed, what their clicks cost and how many became qualified
          leads.
        </li>
        <li>
          <strong>What you sell.</strong> Facts about your business: who your customers are, what you offer and what you
          do not.
        </li>
        <li>
          <strong>The ad promise.</strong> What your ad says the visitor will get.
        </li>
        <li>
          <strong>The page.</strong> What the visitor finds after clicking, and whether it delivers on that promise.
        </li>
      </ol>

      <h2 className={s.h2}>The five decisions</h2>
      <dl className={s.decisions}>
        {ORDER.map((d) => (
          <div key={d}>
            <dt>{VERDICT[d]}</dt>
            <dd>{VERDICT_MEANING[d]}</dd>
          </div>
        ))}
      </dl>

      <h2 className={s.h2}>What Spot will not do</h2>
      <ul className={s.plainList}>
        <li>It does not change anything in your account unless you approve it.</li>
        <li>It does not guess. When your facts do not answer the question, it asks you.</li>
        <li>
          It reports money already spent. It does not promise savings, because past spend is not a forecast.
        </li>
      </ul>

      <p className={s.next}>
        <Link href="/">See it on a sample account</Link> or read how well Spot’s decisions hold up on the{' '}
        <Link href="/evals">evaluations page</Link>.
      </p>
    </div>
  );
}
