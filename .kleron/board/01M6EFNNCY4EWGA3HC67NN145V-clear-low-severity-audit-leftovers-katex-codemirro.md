---
taskId: 01M6EFNNCY4EWGA3HC67NN145V
title: >-
  Clear low-severity audit leftovers (katex, codemirror-json-schema, fontless
  esbuild)
status: in-progress
priority: low
labels:
  - deps
workstream: WS33
workstreamId: WS33-7
order: 0
created: '2026-11-02T15:57:26.810Z'
updated: '2026-11-02T19:24:50.081Z'
---
## Why

Small items left after PR #181. None is urgent; batch them into one PR.

## Items

- **katex** 0.16.47 → 0.19.x: prototype pollution can bypass trust restrictions (low, needs ≥0.18.2). It's a major bump, so check math rendering in chat, Prose and Wiki, and that mermaid's own katex use still resolves.
- **codemirror-json-schema** 0.8.1 → `json-schema-library` → `deepmerge` prototype poisoning (low). There's no upstream fix. Check for a newer codemirror-json-schema, try an `overrides` pin for `json-schema-library`, or accept the risk and note why.
- **fontless esbuild**: `npm audit fix` in #181 downgraded `fontless`'s nested esbuild from 0.27.3 to 0.27.2 to dodge a Windows-only dev-server advisory, which brings an `install-scripts` warning. Revisit once `@nuxt/fonts` / `fontless` ships with esbuild ≥0.28.1, or add an override.
- **ESLint chain** (~15 moderates via nested `minimatch` / `brace-expansion` in `@eslint/*` and `typescript-eslint`): recheck when upstream releases. Dev only.

## Done when

Each item is either fixed or has a recorded accept-risk reason on this card.

## Outcome (2026-11-02)

- **katex**: fixed. katex is now `^0.19.1`. mermaid 11 pinned katex `^0.16`, so mermaid also moved to `^12.2.0`, which brings its own katex 0.18.10 (≥0.18.2). Only `ProseMathView` renders KaTeX, and nothing selects KaTeX's internal classes, so the 0.18 class rename has no effect here. Chat and Wiki don't render math. Mermaid 12 changes the default layout and look, so `utils/mermaid.ts` pins `layout: 'dagre'` and `look: 'classic'` to keep the v11 output.
- **codemirror-json-schema / deepmerge**: risk accepted. 0.8.1 is still the latest release and it needs `json-schema-library ^9`. v11 is a rewrite, so an override would break the API. deepmerge ≤4.3.1 has no patched release. It runs only on schema merging in the settings JSON editor, and that schema is Kleron's own generated settings schema, so it never sees untrusted input. Recheck when codemirror-json-schema moves to json-schema-library ≥10.
- **fontless esbuild**: fixed. An `overrides.fontless.esbuild: ^0.28.1` entry replaces 0.27.2 with 0.28.2. `allowScripts` drops the stale `esbuild@0.27.3` and adds `esbuild@0.28.2`. `npm install-scripts ls` is clean. Remove the override once `@nuxt/fonts`/`fontless` ships esbuild ≥0.28.
- **minimatch chain**: risk accepted, dev and build only. The advisory (GHSA-g3hv-75wg-m249, <11.0.1) now also reaches `electron-builder` (`@electron/asar`, `dir-compare`, `filelist`), not just ESLint. These consumers pin minimatch 3/5/9, whose API differs from 11, so a global override would break them. The glob patterns come from our own config, not from users. Recheck when ESLint 10 / electron-builder move to minimatch ≥11.
