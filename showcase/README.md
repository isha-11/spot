# Spot's website

This is the source of https://isha-11.github.io/spot-demo/. It's plain HTML, CSS and JavaScript, so there's nothing to install except Node 26.

The demos run Spot's real code in the browser. `engine/` is made from the TypeScript in this repo, with the types taken out and the import paths changed. `engine/shim/` has small replacements for Postgres, `zod` and Node's crypto.

## Open it

From this folder:

```
node tools/serve.mjs
```

Then open http://127.0.0.1:8804/.

## Change it

The text is in `pages/*.html`, and the styles and scripts are in `assets/`. After a change, rebuild the pages:

```
node tools/pages.mjs
```

`index.html`, `evals/`, `stories/`, `how-it-works/`, `engine/` (except `run.js` and `shim/`), `assets/data.js` and `assets/excerpts.js` are generated, so changes you make there get overwritten.

## Test it

The site links to exact lines of Spot's code, so it's tied to one commit. To run the tests, you need a copy of Spot at that commit:

```
git worktree add ../../spot-pin 59f2b2dc845f175d64972b3d2756cf126584cc3f
node tools/test.mjs ../../spot-pin
```

This runs Spot's unit tests on the browser version and compares its output with the original on every benchmark case and demo story. It also checks what reaches the account when a reply is lost, a worker dies or the facts change.

## Other scripts

`<copy>` is that same copy of Spot.

| Script | What it does |
|---|---|
| `tools/port.mjs <copy>` | Rebuilds `engine/` from Spot's TypeScript |
| `tools/data.mjs <copy>` | Rebuilds the results and code excerpts from committed files |
| `tools/publish.mjs <checkout>` | Copies the finished site into a checkout of `isha-11/spot-demo`. You commit and push it yourself |

To move to a newer commit, change `PIN` in `tools/port.mjs` and `tools/pages.mjs`, the commit in `tools/data.mjs`, and the checkout commands in `pages/`. Then run `port`, `data`, `pages` and `test`.
