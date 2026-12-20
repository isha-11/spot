import type { Metadata } from 'next';
import { TryButton } from '../../components/TryButton';
import s from '../../ui/styles/stories.module.css';
import { StoryIcon } from '../../ui/icons/StoryIcon';
import { socialMetadata } from '../../lib/seo';
import { STORIES } from './stories';

export const metadata: Metadata = socialMetadata({
  title: 'Demo stories · Spot',
  description: 'Three small businesses, each with a paid search problem. Pick one and open its practice audit.',
  path: '/stories',
});

export default function StoriesPage() {
  return (
    <div className={s.wrap}>
      <p className={s.eyebrow}>Demo stories</p>
      <h1 className={s.title}>Pick a business. See its wasted clicks.</h1>
      <p className={s.dek}>
        Each story is a fictional business with a real kind of search ad problem. Open one to read the searches, the ad and the
        page together. You can switch stories from inside any audit.
      </p>
      <ul className={s.grid}>
        {STORIES.map((st) => (
          <li key={st.id} className={`${s.card} ${s[st.id]}`}>
            <span className={s.icon}>
              <StoryIcon id={st.id} />
            </span>
            <div className={s.cardBody}>
              <h2 className={s.cardTitle}>{st.name}</h2>
              <p className={s.trade}>{st.trade}</p>
              <p className={s.hook}>{st.hook}</p>
              <p className={s.lesson}>{st.lesson}</p>
              <ul className={s.tags}>
                <li className={s.tag}>Prepared walkthrough</li>
                <li className={s.tag}>{st.searches}</li>
                <li className={s.tag}>Fictional data</li>
              </ul>
            </div>
            <div className={s.cardAction}>
              <TryButton label={st.cta} story={st.id} />
            </div>
          </li>
        ))}
      </ul>
      <p className={s.note}>
        These are prepared walkthroughs with fictional data, not live results, and they show no scores. Switching opens the last
        saved review for each business.
      </p>
    </div>
  );
}
