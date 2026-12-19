import { LINKEDIN_URL, REPO_URL } from '../lib/source';
import { GitHubIcon, LinkedInIcon } from '../ui/icons/SocialIcons';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <p>Spot, built by Isha.</p>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          <GitHubIcon /> GitHub<span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
          <LinkedInIcon /> LinkedIn<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </footer>
  );
}
