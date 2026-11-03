---
taskId: 01M38PBR2YWK4Y6VDGDEZ3PV9E
title: >-
  Remove dead-weight runtime dependencies (biome js-api/wasm-web, dinkie icons,
  @types/qrcode placement)
status: in-review
priority: high
labels:
  - dependencies
  - supply-chain
  - packaging
workstream: WS16
workstreamId: WS16-18
effort: low
order: 2
created: '2026-09-24T03:11:49.845Z'
updated: '2026-11-03T19:56:42.304Z'
---
**Goal:** Drop packages that ship in the asar but are referenced nowhere in `src/`. Four `package.json` lines, no code changes. Every claim below was re-verified by grep on 2026-09-23.

### Evidence
| Package | Placement | References in `src/` | Action |
|---|---|---|---|
| `@biomejs/js-api` ^4.0.0 | `dependencies` | 0 | delete |
| `@biomejs/wasm-web` ^2.4.13 | `dependencies` | 0 (a large WASM blob going into the asar) | delete |
| `@iconify-json/dinkie-icons` ^1.2.0 | `devDependencies` | 0, including the bare string `dinkie` | delete |
| `@types/qrcode` ^1.5.6 | `dependencies` | types only | move to `devDependencies` |

The formatter uses only `@biomejs/wasm-nodejs` (`src/main/formatter/biomeWorker.ts:110`). Keep that one.

### Scope
- Edit `package.json`, then `npm install` so `package-lock.json` follows. Do not hand-edit the lock.
- Do not touch `qrcode` itself here; that is its own card (zero-dependency swap).

### Verify
- `grep -r` for each removed name in `src/` and `electron.vite.config.*` still returns nothing.
- Biome formatting still works in the app (format a `.ts` file from the editor).
- `npm run lint && npm run typecheck` + vitest green.
- Packaged size check is optional but worth recording: `npm run build` before/after, note the asar delta in the PR.

### Parallelization
Independent of everything except the dependency-hygiene guard card, which should land after this so it starts green.

### Lifecycle / sign-off
Push → in-review. No human verification beyond the formatter check.
