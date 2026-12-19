'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ThemeToggle } from './ThemeToggle';
import { SpotMark } from '../ui/mascot/SpotMascot';

const LINKS = [
  { href: '/stories', label: 'Demo stories' },
  { href: '/how-it-works', label: 'How it works' },
  { href: '/evals', label: 'Evaluations' },
];

export function SiteNav() {
  const path = usePathname() ?? '/';
  const on = (href: string) => path === href || path.startsWith(`${href}/`);
  return (
    <div className="site-header-inner">
      <Link href="/" className="brand" aria-current={path === '/' ? 'page' : undefined}>
        <SpotMark size={30} />
        <span>Spot</span>
      </Link>
      <nav aria-label="Primary" className="site-nav">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} aria-current={on(l.href) ? 'page' : undefined}>
            {l.label}
          </Link>
        ))}
      </nav>
      <ThemeToggle />
    </div>
  );
}
