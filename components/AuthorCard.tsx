import { LINKEDIN_URL, REPO_URL } from '../lib/source';
import { GitHubIcon, LinkedInIcon } from '../ui/icons/SocialIcons';
import s from '../ui/styles/author-card.module.css';

export function AuthorCard() {
  return (
    <aside className={s.card} aria-labelledby="author-h">
      <div>
        <h2 id="author-h" className={s.name}>Built by Isha.</h2>
        <p className={s.line}>
          I build LLM projects like this one, and I care most about telling when a model gets it wrong. Happy to talk about any of it.
        </p>
      </div>
      <div className={s.links}>
        <a className={s.primary} href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
          <LinkedInIcon />
          <span>Message me on LinkedIn</span>
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a className={s.secondary} href={REPO_URL} target="_blank" rel="noopener noreferrer">
          <GitHubIcon />
          <span>Read the source</span>
          <span className="sr-only"> (opens GitHub)</span>
        </a>
      </div>
    </aside>
  );
}
