'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { StoryIcon } from '../ui/icons/StoryIcon';
import { STORIES, storyByBusiness, type Story } from '../app/stories/stories';
import { clientPost } from './api';
import s from '../ui/styles/stories.module.css';

export function StorySwitcher({ businessId, bare = false, className }: { businessId: string; bare?: boolean; className?: string }) {
  const router = useRouter();
  const current = storyByBusiness(businessId);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Story | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const firstOption = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) firstOption.current?.focus();
    else if (wasOpen.current) toggleRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  async function pick(story: Story) {
    if (busy.current) return;
    busy.current = true;
    setPending(story);
    setError(null);
    const res = await clientPost<{ turnId: string; accountId: string }>('/api/demo/sandbox', { story: story.id });
    if (!res.ok || !res.data?.turnId) {
      busy.current = false;
      setPending(null);
      setError(res.ok ? 'The story opened but no audit id came back.' : res.error);
      return;
    }
    router.push(`/t/${res.data.turnId}`);
  }

  const others = STORIES.filter((x) => x.businessId !== current?.businessId);
  const list = current ? others : STORIES;

  return (
    <section
      className={`${bare ? className ?? '' : s.switcher} ${current ? s[current.id] : ''}`}
      aria-label="Demo story"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open && !busy.current) setOpen(false);
      }}
    >
      <div className={s.intro}>
        {current && !bare ? (
          <span className={`${s.icon} ${s.iconSm}`}>
            <StoryIcon id={current.id} size={28} />
          </span>
        ) : null}
        {bare ? null : (
          <div className={s.introText}>
            <p className={s.kicker}>Demo story</p>
            <p className={s.introName}>{current ? current.name : 'Practice account'}</p>
            {current ? <p className={s.introHook}>{current.hook}</p> : null}
          </div>
        )}
        <button
          ref={toggleRef}
          type="button"
          className={`secondary ${s.toggle}`}
          aria-expanded={open}
          aria-controls="story-switcher-panel"
          onClick={() => setOpen((v) => !v)}
          disabled={pending !== null}
        >
          Switch story
        </button>
      </div>
      {open ? (
        <ul id="story-switcher-panel" className={s.panel}>
          {current ? (
            <li className={`${s.optionCurrent} ${s[current.id]}`} aria-current="true">
              <span className={`${s.icon} ${s.iconSm}`}>
                <StoryIcon id={current.id} size={26} />
              </span>
              <span className={s.optText}>
                <span className={s.optName}>{current.name} (current)</span>
                <span className={s.optHook}>{current.short}</span>
              </span>
            </li>
          ) : null}
          {list.map((story, i) => (
            <li key={story.id} className={s[story.id]}>
              <button
                ref={i === 0 ? firstOption : undefined}
                type="button"
                className={s.option}
                disabled={pending !== null}
                onClick={() => pick(story)}
              >
                <span className={`${s.icon} ${s.iconSm}`}>
                  <StoryIcon id={story.id} size={26} />
                </span>
                <span className={s.optText}>
                  <span className={s.optName}>{pending?.id === story.id ? `Opening ${story.name}…` : story.name}</span>
                  <span className={s.optHook}>{story.short}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="sr-only" role="status">
        {pending ? `Opening ${pending.name}` : ''}
      </p>
      {error ? (
        <p className={`error-text ${s.status}`} role="alert">
          {error}
        </p>
      ) : null}
      {open ? (
        <p className={s.reassure}>Switching opens the last saved review for each business.</p>
      ) : null}
    </section>
  );
}
