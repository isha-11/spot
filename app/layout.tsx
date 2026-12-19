import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SiteNav } from '../components/SiteNav';
import '../ui/styles/global.css';

export const metadata: Metadata = {
  title: 'Spot: which searches are worth paying for?',
  description:
    'Spot compares each search that triggered your ad with what you sell, what the ad promises and what the page says, then shows the evidence.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header className="site-header">
          <SiteNav />
        </header>
        <main id="main" className="page">
          {children}
        </main>
      </body>
    </html>
  );
}
