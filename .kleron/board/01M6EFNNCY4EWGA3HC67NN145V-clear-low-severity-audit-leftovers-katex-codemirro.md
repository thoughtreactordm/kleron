---
taskId: 01M6EFNNCY4EWGA3HC67NN145V
title: >-
  Clear low-severity audit leftovers (katex, codemirror-json-schema, fontless
  esbuild)
status: backlog
priority: low
labels:
  - deps
workstream: WS33
workstreamId: WS33-7
order: 179
created: '2026-11-02T15:57:26.810Z'
updated: '2026-11-02T15:57:26.810Z'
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
