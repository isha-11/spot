import type { ReactNode } from 'react';
import { SOURCE, sourceUrl, type SourceKey } from '../lib/source';

/** A file path that opens the code on GitHub. Renders the path itself unless children are given. */
export function SourceLink({ to, children, className }: { to: SourceKey; children?: ReactNode; className?: string }) {
  const ref = SOURCE[to];
  return (
    <a className={['source-link', className].filter(Boolean).join(' ')} href={sourceUrl(ref)} target="_blank" rel="noopener noreferrer">
      {children ?? <code>{ref.path}</code>}
      <span className="sr-only"> (opens GitHub)</span>
    </a>
  );
}

export function ExternalLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a className={className} href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
