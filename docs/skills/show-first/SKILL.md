---
name: show-first
description: Use when asked to create, build, redesign or refresh a website, landing page, marketing site or web app front end from a brief. Produces a complete, art-directed first pass that demonstrates the product before asking visitors to click.
---

# Show First

Turn any brief into one complete, polished website in a single pass. The visitor should understand the product within seconds, without clicking anything.

## Principles

1. **Solve a concrete problem.** Name the audience and the specific problem they have today. Every section serves that problem.
2. **Show before asking.** Open with an immediate hook, then automatically play a real, domain-specific decision and its consequence (a scene, a before/after, a simulated run). Never hide the demonstration behind a tab, toggle or "see demo" button.
3. **One signature artifact.** Craft a single memorable object that carries the story: a receipt, a route map, a score sheet, a recipe card, a contract, a timeline. Avoid generic card grids, stock charts and hidden dashboards.
4. **Personality plus credibility.** A distinct voice and look, backed by honest specifics: real mechanics, real numbers you can defend, honest comparisons. Never invent testimonials, logos, metrics or awards. If proof does not exist, show how the product works instead.
5. **Original art direction per domain.** Choose palette, type, layout and motion from the subject's own world. Do not reuse motifs from earlier projects or from this skill's examples.
6. **Crisp, sparse copy.** Short headlines, one idea per block, concrete nouns, no filler or hype.
7. **Real CTA, real flows.** The primary action must work: a form that submits or stores, a link that resolves, a calculator that computes. No dead buttons or placeholder routes.

## Adapt to site type

- **Utilitarian** (tools, dashboards, docs, booking): the demonstration is the tool itself, prefilled and running on load. Keep navigation and density practical.
- **Content** (blogs, portfolios, publications): the demonstration is the best piece of content, excerpted and visible at once. Prioritize typography, reading comfort and clear wayfinding.
- **Commerce or service**: show a real outcome (a finished order, a quote, a result) before pricing.

## Theme and motion

- Follow the system light/dark preference by default. Offer an explicit toggle (light, dark, system) and persist the choice across **all** screens and pages, applied before first paint to avoid flash.
- Scroll reveals fire once per element, only when that element is actually visible, with a sensible threshold so nothing animates early, especially on mobile. Never replay on scroll back.
- Respect `prefers-reduced-motion`: show the final state, no autoplay movement.
- Render meaningful content on the server or at build time. Animation must enhance, not gate, content. Guard browser-only APIs for SSR.

## Process

1. Read the repo first. Match its framework, folder structure, styling system, lint and test setup. Do not restructure what exists.
2. Keep new UI isolated in its own components and styles, so it can be removed or swapped without side effects.
3. Use free defaults only: system or open-licensed fonts, self-made SVG or CSS art, free or no image sources. Do not add paid services, APIs or dependencies without permission.
4. Build one cohesive result. Do not offer three prototypes, a menu of options, or only a plan. Make decisions and state them briefly.
5. Run it and look at it in a real browser at mobile (about 360-390px), tablet and desktop widths, in both light and dark. Fix overflow, clipping, contrast, tap-target and motion issues yourself, then re-check. Do not hand back known problems for the user to report.
6. Test no-click understanding: load the page, wait, scroll, touch nothing. Could a stranger say what it is, who it is for and what happens next?
7. Never deploy, publish, purchase or run paid generation without explicit permission.
8. Clean up: delete screenshots, scratch pages, temp servers and unused assets you created. Check each target before removing, and leave user files alone.

## Examples

- **Bike repair shop:** hook "Flat? Fixed by lunch." The page auto-plays a ticket moving from drop-off to pickup, with the real parts and price at each step. Signature artifact: the repair tag. Palette from workshop steel and safety orange. CTA: working booking form.
- **Open-source CLI:** a terminal pane types a real command and its real output on load, then the flag that fixes a common mistake. Signature artifact: that terminal session. Utilitarian layout, install command with copy button, docs link.
- **Poetry magazine:** the lead poem sits open and readable at once, set large in a serif. Signature artifact: the printed-page spread. Sparse chrome, issue archive, working subscribe field.

## Checklist

- [ ] Audience and problem stated in one line
- [ ] Hook visible without scrolling
- [ ] Demonstration plays by itself, domain-specific, with a consequence
- [ ] One crafted signature artifact, no generic card or chart filler
- [ ] No fake proof; comparisons are fair
- [ ] Copy trimmed; nothing decorative in words
- [ ] Primary CTA works end to end
- [ ] Light, dark and system themes; choice persists on every screen
- [ ] Reveals fire once, when visible; reduced motion and SSR handled
- [ ] Checked at mobile, tablet, desktop in both themes; issues fixed
- [ ] Matches repo structure; UI isolated; no new paid dependency
- [ ] Nothing deployed or spent; scratch files removed
- [ ] Delivered as one finished site, with a short summary of choices
