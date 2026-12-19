'use client';

import { useEffect, useState } from 'react';

type Choice = 'system' | 'light' | 'dark';
const KEY = 'spot-theme';

const OPTIONS: { value: Choice; label: string; icon: string }[] = [
  { value: 'system', label: 'System', icon: 'M3 5h18v11H3zM8 20h8M12 16v4' },
  {
    value: 'light',
    label: 'Light',
    icon: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  },
  { value: 'dark', label: 'Dark', icon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z' },
];

function apply(choice: Choice) {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

export function ThemeToggle() {
  const [choice, setChoice] = useState<Choice>('system');

  useEffect(() => {
    const attr = document.documentElement.getAttribute('data-theme');
    setChoice(attr === 'light' || attr === 'dark' ? attr : 'system');
  }, []);

  const pick = (next: Choice) => {
    setChoice(next);
    apply(next);
    try {
      if (next === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      // storage unavailable: the choice still applies for this page view
    }
  };

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = OPTIONS[(i + d + OPTIONS.length) % OPTIONS.length]!;
    pick(next.value);
    (e.currentTarget.parentElement?.children[OPTIONS.indexOf(next)] as HTMLElement | undefined)?.focus();
  };

  return (
    <div className="theme-toggle" role="radiogroup" aria-label="Color theme">
      {OPTIONS.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={choice === o.value}
          tabIndex={choice === o.value ? 0 : -1}
          title={`${o.label} theme`}
          onClick={() => pick(o.value)}
          onKeyDown={(e) => onKey(e, i)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={o.icon} />
          </svg>
          <span className="tt-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}
