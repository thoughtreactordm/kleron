---
taskId: 01M6ENQ3P8Y2N07J72FKC7FBRX
title: Upgrade electron-vite 5 → 6 and Vite 7 → 8 (Rolldown)
status: done
priority: low
labels:
  - tooling
  - build
workstream: WS33
workstreamId: WS33-10
dependsOn:
  - 01M6EFMMZQEX2P2E8QVQGSCCRX
order: 15
created: '2026-11-02T17:43:05.669Z'
updated: '2026-11-02T21:37:12.360Z'
---
## Why

The Electron upgrade does **not** need this (`spec-electron-upgrade` §4). electron-vite 5 maps unknown Electron majors to its newest known transpile target (`node22.20` / `chrome142`), which is safe. Still, 5.x won't get new targets, and 6.0.0 is the line that tracks Vite 8 (Rolldown). This is a separate migration with its own breaking changes, so keep it out of the Electron card.

## Scope

- `electron-vite` → `^6`, `vite` → `^8` (6.x still accepts Vite 6/7, so the two bumps can be split if Rolldown causes trouble).
- 6.0 breaking changes to check against `electron.vite.config.ts`: config resolution reworked and user config isolated per sub-build; `rollupOptions` vs `rolldownOptions` compatibility; bytecode compiler now a single invocation run inside Electron (we may not use bytecode, so confirm); ESM shim change (#906).
- Check every Vite plugin we load (`@vitejs/plugin-vue`, Nuxt UI / Tailwind v4 vite plugin, any others in the config) for Vite 8 support.
- Set `build.target` explicitly for main/preload (`node24`) and renderer (`chrome156`) so syntax tracks the Electron we ship, not the tool's lookup table.
- Compare bundle size and build time before and after (see the spec-codemirror-editor §8.1 measurement method).

## Done when

- `npm run dev`, `npm run build` and `npm run build:unpack` work; the app boots packaged (test from /tmp).
- `npm run lint && npm run typecheck`, `npx vitest run` green (vitest 4 is WS33's separate vitest card; sequence the two so they don't fight over the vite peer).
