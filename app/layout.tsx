import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Spot',
  description: 'Spot audits search terms against what a business sells and what the landing page says, and shows the evidence.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header className="site-header">
          <Link href="/" className="brand">
            Spot
          </Link>
          <nav aria-label="Primary">
            <Link href="/evals">Evaluations</Link>
          </nav>
        </header>
        <main id="main" className="page">
          {children}
        </main>
      </body>
    </html>
  );
}
