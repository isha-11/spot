import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SiteFooter } from '../components/SiteFooter';
import { SiteNav } from '../components/SiteNav';
import { SITE_URL, socialMetadata } from '../lib/seo';
import '../ui/styles/global.css';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  ...socialMetadata({
    title: 'Spot: which searches are worth paying for?',
    description:
      'Spot compares each search that triggered your ad with what you sell, what the ad promises and what the page says, then shows the evidence.',
    path: '/',
  }),
};

const PREPAINT = `try{var t=localStorage.getItem('spot-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT }} />
      </head>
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
        <SiteFooter />
      </body>
    </html>
  );
}
