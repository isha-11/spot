# GitHub Pages demo

Target: https://isha-11.github.io/spot-demo/ (static, `$0`, no server, no source published).

## Build

```
npm ci
npm run build:pages
```

Output goes to `out/` (git-ignored). Publish only the contents of `out/` to the Pages repo/branch.

## How it works

`scripts/build-pages.mjs` never touches the live `.next` or the source tree. It:

1. Creates `.pages-stage-XXXX/` inside the repo (git-ignored, deleted afterwards).
2. Copies only `app/` (without `app/api` and `app/ledger`), `components/`, `ui/`, `lib/`, and `eval/intent/{cli,score,baselines}.ts`. `.env*`, `.git`, `.next` and source maps are never copied. `node_modules` is symlinked.
3. Copies exactly one eval report, `eval/intent/results/dev-live-verified.json`. No sealed reports, other results or traces.
4. Applies staging-only changes from `scripts/pages/`:
   - `next.config.ts`: `output: 'export'`, `trailingSlash: true`, `basePath: '/spot-demo'`, unoptimized images, no browser source maps.
   - `turn-page.tsx` replaces `app/t/[turnId]/page.tsx` with `generateStaticParams` for `northwind`, `northpeak`, `coolbreeze`, `northwind-yes`, `northwind-no` (`dynamicParams = false`).
   - `export const dynamic = 'force-dynamic'` is stripped from `app/evals/page.tsx` (the build fails if that line disappears).
5. Runs `next build` with `NEXT_PUBLIC_SPOT_STATIC=1` (`DATABASE_URL` removed from the environment), copies `out/` to the repo root, adds `.nojekyll`, then checks: required routes exist, no `.map` files, no `api/` or `ledger/`, assets are under `/spot-demo/_next/`.

## Routes

`/`, `/evals/`, `/how-it-works/`, `/stories/`, `/t/<turnId>/` for the five ids above, `/404.html`.

## Caveats

- `next/link` and Next assets honor `basePath`. Raw `fetch('/api/...')` calls and plain `<a href="/...">` do not. In static mode the UI must not call `/api`; that is the static-mode work done separately. Until it lands, `/t/*` pages will show their API error state.
- Turn ids outside the five listed are 404 on Pages.
