'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ThemeToggle } from './ThemeToggle';
import { SpotMark } from '../ui/mascot/SpotMascot';
import { GitHubIcon, LinkedInIcon } from '../ui/icons/SocialIcons';
import { REPO_URL, LINKEDIN_URL } from '../lib/source';

const LINKS = [
  { href: '/evals', label: 'Evaluations', also: [] as string[] },
  { href: '/stories', label: 'Demo stories', also: ['/t'] },
  { href: '/how-it-works', label: 'How it works', also: [] as string[] },
];

export function SiteNav() {
  const path = usePathname() ?? '/';
  const match = (href: string) => path === href || path.startsWith(`${href}/`);
  const on = (l: (typeof LINKS)[number]) => [l.href, ...l.also].some(match);
  return (
    <div className="site-header-inner">
      <Link href="/" className="brand" aria-current={path === '/' ? 'page' : undefined}>
        <SpotMark size={30} />
        <span>Spot</span>
      </Link>
      <nav aria-label="Primary" className="site-nav">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} aria-current={on(l) ? 'page' : undefined}>
            {l.label}
          </Link>
        ))}
      </nav>
      <a className="site-gh" href={REPO_URL} target="_blank" rel="noopener noreferrer" aria-label="Spot source code on GitHub (opens in a new tab)">
        <GitHubIcon size={20} />
      </a>
      <a className="site-gh" href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer" aria-label="Isha on LinkedIn (opens in a new tab)">
        <LinkedInIcon size={20} />
      </a>
      <ThemeToggle />
    </div>
  );
}
