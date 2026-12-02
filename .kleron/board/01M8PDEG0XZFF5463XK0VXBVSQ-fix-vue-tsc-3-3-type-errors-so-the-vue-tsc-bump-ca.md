---
taskId: 01M8PDEG0XZFF5463XK0VXBVSQ
title: Fix vue-tsc 3.3 type errors so the vue-tsc bump can land
status: done
labels:
  - deps
  - typecheck
order: 0
created: '2026-11-30T14:23:53.883Z'
updated: '2026-11-30T15:04:48.797Z'
---
The Monday hygiene job (2026-11-30) held vue-tsc back at its current lockfile version. With vue-tsc 3.3.14 (inside the `^3.1.6` range), `npm run typecheck` reports 16 new errors, all `TS2339 Property 'value' does not exist on type …`:

- `src/renderer/src/components/settings/SettingsOllamaModels.vue`: 8 errors. `.value` is read on the object a composable returns (`{ installed, installedLoading, …, supportsTools }`), not on a ref. vue-tsc 3.3 no longer unwraps it in the template or script.
- `src/renderer/src/components/settings/SettingsProviders.vue:55` and nearby: 8 errors. `.value` is read on the settings Pinia `Store` itself.

Reproduce: run `npm ci`, then `npm update vue-tsc`, then `npx electron-vite build && npm run typecheck`. The build step generates the auto-import types, so without it a worktree shows about 66 unrelated `useToast` errors.

Done when the code reads the refs correctly, typecheck is clean on vue-tsc 3.3.x, and the lockfile bump for vue-tsc is included. Base the branch on main once PR #4 (the lockfile bumps) is merged.
