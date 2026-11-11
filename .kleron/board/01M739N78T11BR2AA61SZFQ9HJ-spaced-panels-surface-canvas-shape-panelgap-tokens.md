---
taskId: 01M739N78T11BR2AA61SZFQ9HJ
title: 'Spaced panels: surface.canvas + shape.panelGap tokens'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-30
order: 1
created: '2026-11-10T17:56:23.961Z'
updated: '2026-11-10T18:41:19.713Z'
---
Spec: [[spec-spaced-panels]], §5.1, §5.2, §6 unit 2. S2, S6, S10, S16. Builds on [[spec-theme-token-layer]].

Branch `ws9/spaced-panels-tokens` from `experiment/ui-2-0`. Merge it back **locally** (S18). This can run beside the spike: ship the starting canvas values from §5.1, then tune them once the spike's findings land.

## Scope
- `src/shared/theme/tokens.ts` and `themes.ts`:
  - `surface.canvas`: cssVar `--kleron-surface-canvas`, colour, group `surface`. Per-variant values within one ramp step of today's strip mix.
  - `shape.panelGap`: cssVar `--kleron-shape-panel-gap`, kind `length`, group `shape`, default `0px`, label "Panel spacing".
  - Both ids are public and a stability promise (K2).
- `panelGapPx(tokens): number` and `isSpaced(tokens)` in `src/shared/theme/`, as pure functions shared by renderer and main.
  - Accepts px, or rem × 16. Anything else, including `banana` and `calc(...)`, returns 0. Clamp to 0–24.
- `src/renderer/src/theme/bridge.css`: a `bg-canvas` utility. Mirror how Nuxt UI registers `bg-default`. The variable block stays unlayered (K4).
- `applyTheme.ts` / `useThemeSync`: set `data-panel-spacing="flush"|"spaced"` on `<html>` and write `--kleron-panel-gap-px`. Add both to the pre-paint replay cache.
- `main.css`: a Tailwind custom variant `spaced:` keyed on that attribute.
- Noctalia import mapping for `surface.canvas`. Contrast pairs for text on the canvas.

## Done when
- `tokenRows.test.ts` and `resolve.test.ts` pass.
- A new `panelGapPx` test covers px, rem, junk, `calc()` and clamping.
- `npm run lint && npm run typecheck` is green. Check the real exit code, because lint chains `audit:colours`.
