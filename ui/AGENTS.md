# ui/: design-only zone

This directory holds all presentation for the web app. Work here is visual polish only.

## Path map

| Path | What it styles |
| --- | --- |
| `styles/global.css` | Tokens, resets, base elements, shared classes (nav, brand). Imported by `app/layout.tsx` |
| `styles/home.module.css` | Landing page, `app/page.tsx` |
| `styles/stories.module.css` | Demo stories page and `components/StorySwitcher.tsx` |
| `styles/how-it-works.module.css` | `app/how-it-works/page.tsx` |
| `styles/evals.module.css` | `app/evals/page.tsx` |
| `styles/intent.module.css` | Audit view: `TurnView`, `IntentRow`, `IntentSimulator`, `ClarifyAsk` |
| `styles/clarify.module.css` | Clarification question in `ClarifyAsk` |
| `styles/review-update.module.css` | `components/ReviewUpdate.tsx` |
| `mascot/SpotMascot.tsx` | Spot mascot and `SpotMark` (decorative SVG) |
| `icons/StoryIcon.tsx` | Per-story SVG icons (decorative) |

`app/icon.svg` stays in `app/`: Next.js treats it as a special file.

## Boundary

- Edit only files inside `ui/`. Change colors, type, spacing, layout, motion, and SVG artwork.
- Treat `app/` and `components/` as read-only. They hold markup and behavior. If a design needs a new element, class, or prop, ask for the structural change instead of making it.
- Keep every class name and CSS-module selector the TSX files use. Do not rename or delete one. Adding new selectors is fine.
- Keep the exported names and props of `SpotMascot`, `SpotMark`, and `StoryIcon`.
- Keep responsive layouts working and accessibility intact: contrast, visible focus styles, `aria-*` and titles in SVGs, reduced-motion handling.
- Keep safety states visible and distinct: warnings, blocked or rejected proposals, clarification prompts, and approval controls must never be hidden, shrunk to unreadable, or made to look like success.
- No secrets, no `.env` files, no new runtime dependencies, no network calls.

## Pages to check

Run `npm run dev`, then look at each page at mobile and desktop widths:

- `/` landing
- `/stories` demo stories (all three story cards and icons)
- `/how-it-works`
- `/evals`
- `/ledger`
- `/t/<turnId>` audit view. Open a story from `/stories` to get one, including its clarification and review states.

Before finishing, run `npm run typecheck`, `npm run build` and `npm test`.
