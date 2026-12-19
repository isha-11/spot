'use client';

import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';

/**
 * Scroll-triggered reveals.
 *
 * 'settled': final content, no animation. This is what the server renders, what no-JS and
 *            reduced-motion visitors see, and what anything already scrolled past gets.
 * 'idle':    armed after hydration, waiting for the element to enter meaningful view.
 * 'play':    the element crossed the trigger line, so its CSS animation runs.
 *
 * One shared IntersectionObserver wakes the check, and a rAF-throttled scroll/resize sweep
 * backs it up so a fast scroll or anchor jump can never leave an element hidden.
 */
export type RevealState = 'settled' | 'idle' | 'play';

/** Fraction of the viewport height from the top. An element plays once its top is above this line. */
const LINE = 0.7;

type Outcome = 'play' | 'settled';
type Callback = (outcome: Outcome) => void;

const watched = new Map<Element, Callback>();
let edgeObserver: IntersectionObserver | null = null;
let fullObserver: IntersectionObserver | null = null;
let listening = false;
let frame = 0;

export function motionAllowed(): boolean {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function evaluate(el: Element): Outcome | null {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  if (r.bottom <= 0) return 'settled';
  if (r.top <= vh * LINE) return 'play';
  if (r.top >= 0 && r.bottom <= vh) return 'play';
  const doc = document.documentElement;
  if (window.scrollY + vh >= doc.scrollHeight - 2 && r.top < vh - 24) return 'play';
  return null;
}

function check(el: Element) {
  const cb = watched.get(el);
  if (!cb) return;
  const outcome = evaluate(el);
  if (!outcome) return;
  unwatch(el);
  cb(outcome);
}

function sweep() {
  frame = 0;
  for (const el of [...watched.keys()]) check(el);
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(sweep);
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('hashchange', schedule);
  window.addEventListener('pageshow', schedule);
}

function unlisten() {
  if (!listening) return;
  listening = false;
  window.removeEventListener('scroll', schedule);
  window.removeEventListener('resize', schedule);
  window.removeEventListener('hashchange', schedule);
  window.removeEventListener('pageshow', schedule);
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

function observers() {
  if (!edgeObserver) {
    const wake: IntersectionObserverCallback = (entries) => entries.forEach((e) => check(e.target));
    edgeObserver = new IntersectionObserver(wake, { rootMargin: `0px 0px -${(1 - LINE) * 100}% 0px`, threshold: 0 });
    fullObserver = new IntersectionObserver(wake, { threshold: 1 });
  }
}

function unwatch(el: Element) {
  watched.delete(el);
  edgeObserver?.unobserve(el);
  fullObserver?.unobserve(el);
  if (watched.size === 0) unlisten();
}

function watch(el: Element, cb: Callback): () => void {
  const now = evaluate(el);
  if (now) {
    cb(now);
    return () => {};
  }
  observers();
  watched.set(el, cb);
  edgeObserver!.observe(el);
  fullObserver!.observe(el);
  listen();
  return () => unwatch(el);
}

type Options = {
  /** False when another unit owns this element's timing (e.g. desktop group vs stacked mobile). */
  enabled?: boolean;
  /** While false the element stays idle, even if it is in view. */
  gate?: boolean;
};

export function useReveal<T extends HTMLElement = HTMLElement>({ enabled = true, gate = true }: Options = {}) {
  const [el, setEl] = useState<T | null>(null);
  const [state, setState] = useState<RevealState>('settled');
  const [epoch, setEpoch] = useState(0);
  const rearm = useCallback(() => setEpoch((n) => n + 1), []);

  useLayoutEffect(() => {
    setState(el && enabled && motionAllowed() ? 'idle' : 'settled');
  }, [el, enabled, epoch]);

  useLayoutEffect(() => {
    if (!el || !enabled || !gate || !motionAllowed()) return;
    return watch(el, setState);
  }, [el, enabled, gate, epoch]);

  return { ref: setEl, state, rearm };
}

/** True when the viewport is narrower than `minRem`. Server and first client render report false. */
export function useBelow(minRem: number): boolean {
  const query = `(min-width: ${minRem}rem)`;
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => !window.matchMedia(query).matches,
    () => false,
  );
}

/** True once mounted on a client that can run reveal animations. */
export function useCanReveal(): boolean {
  return useSyncExternalStore(
    () => () => {},
    motionAllowed,
    () => false,
  );
}
