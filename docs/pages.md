# GitHub Pages demo

> **This describes the earlier demo.** Since 2026-12-22 the live site at https://isha-11.github.io/spot-demo/ is a separate static site built from [`showcase/`](../showcase/README.md), and `npm run build:pages` does not build it. Do not publish `out/` to `isha-11/spot-demo`: it would replace the live site.

Target: https://isha-11.github.io/spot-demo/ (static, `$0`, no server).

## Build

```
npm ci
npm run build:pages
```

Output goes to `out/` (git-ignored).

## Publishing

- Always publish only the contents of `out/`, never the repo root, to the separate public repo `isha-11/spot-demo`, branch `main`.
- Never run `git init` (or keep a `.git`) inside `out/`: every build deletes and recreates `out/`. Copy its contents into a separate checkout of `isha-11/spot-demo` and commit there.
- Keep `out/.nojekyll` in what you publish so GitHub Pages serves `_next/` as is.
- What the Pages repo serves is compiled, minified JS, CSS, HTML and the eval reports (dev and the aggregate sealed summary). The source lives in the public repo `isha-11/spot`; `.env` files and traces are never committed to either.
- The site links into `isha-11/spot` on `main`. Every link is listed in `lib/source.ts`, and `tests/source-links.test.ts` fails if a linked file is missing or a line anchor drifts, so push source before deploying Pages.

## How it works

`scripts/build-pages.mjs` never touches the live `.next` or the source tree. It:

1. Creates `.pages-stage-XXXX/` inside the repo (git-ignored, deleted afterwards).
2. Copies only `app/` (without `app/api` and `app/ledger`), `components/`, `ui/`, `lib/`, and `eval/intent/{cli,score,baselines}.ts`. `.env*`, `.git`, `.next` and source maps are never copied. `node_modules` is symlinked.
3. Copies the eval reports the page reads: `eval/intent/results/dev-live-verified.json` and the aggregate-only sealed summary `eval/intent/results/sealed.json` (counts only, no per-query content). No other results or traces.
4. Applies staging-only changes from `scripts/pages/`:
   - `next.config.ts`: `output: 'export'`, `trailingSlash: true`, `basePath` from `PAGES_BASE` (default `/spot-demo`), unoptimized images, no browser source maps.
   - `turn-page.tsx` replaces `app/t/[turnId]/page.tsx` with `generateStaticParams` for `northwind`, `northpeak`, `coolbreeze`, `northwind-yes`, `northwind-no` (`dynamicParams = false`).
   - `export const dynamic = 'force-dynamic'` is stripped from `app/evals/page.tsx` (the build fails if that line disappears).
5. Runs `next build` with `NEXT_PUBLIC_SPOT_STATIC=1` and `PAGES_BASE` (`DATABASE_URL` removed from the environment), copies `out/` to the repo root, adds `.nojekyll`, then checks: required routes exist, no `.map` files, no `api/` or `ledger/`, assets are under `${PAGES_BASE}/_next/` (default `/spot-demo/_next/`).

## Routes

`/`, `/evals/`, `/how-it-works/`, `/stories/`, `/t/<turnId>/` for the five ids above, `/404.html`.

## Static behavior

The shipped site has no server and makes no live API calls. The UI runs a local browser simulation: turns, proposals and decisions are computed client-side with scripted choices (the demo stories and their yes/no outcomes), and nothing is sent to or stored on a server. No database, mock ads service, LLM provider or account is involved.

## Caveats

- Turn ids outside the five listed are 404 on Pages.
- State lives in the visitor's browser only and is not shared between visitors.
