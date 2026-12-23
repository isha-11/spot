# Spot's website

The source of https://isha-11.github.io/spot-demo/. Plain HTML, CSS and JavaScript modules, with no framework and no install step. It needs Node 26.

The demos run Spot's own checks, block matching, write and recovery code, and mock Ads API in the browser. `engine/` is generated from the TypeScript in this repo with only the types and import paths changed. Postgres, `zod` and Node's crypto are replaced by the small stand-ins in `engine/shim/`.

## Open it

From this folder:

```
node tools/serve.mjs
```

Then open http://127.0.0.1:8804/.

## Change it

Edit `pages/*.html` for the text and `assets/` for styles and scripts, then rebuild the pages:

```
node tools/pages.mjs
```

`index.html`, `evals/`, `stories/`, `how-it-works/`, `engine/` (except `run.js` and `shim/`), `assets/data.js` and `assets/excerpts.js` are generated. Do not edit them by hand.

## Test it

The site is pinned to one commit, so its code links and line numbers stay right. The test needs a copy of Spot at that commit:

```
git worktree add ../../spot-pin 59f2b2dc845f175d64972b3d2756cf126584cc3f
node tools/test.mjs ../../spot-pin
```

It runs Spot's own unit tests against the browser build, compares the browser build with the original on every benchmark case and demo story, and checks what reaches the account after each fault.

| Tool | What it does |
|---|---|
| `tools/port.mjs <copy>` | Rebuilds `engine/` from Spot's TypeScript |
| `tools/data.mjs <copy>` | Rebuilds the results and code excerpts from committed files |
| `tools/publish.mjs <checkout>` | Copies the finished site into a checkout of `isha-11/spot-demo`. It does not commit or push |

To move to a newer commit, change `PIN` in `tools/port.mjs` and `tools/pages.mjs`, the commit in `tools/data.mjs`, and the checkout commands in `pages/`. Then run `port`, `data`, `pages` and `test`.
