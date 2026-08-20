---
taskId: 01KYMQABVKCCMW3611AJ4NW5M8
title: 'LSP registry: open the server model + dynamic settings'
status: in-progress
priority: medium
labels:
  - editor
  - main
  - codemirror
  - lsp
  - settings
workstream: WS15
workstreamId: WS15-11
dependsOn:
  - 01KYGTD0F83XS1PRFD3N68Y01C
effort: high
order: 0
created: '2026-07-28T16:00:57.202Z'
updated: '2026-08-20T21:21:26.441Z'
---
**Agent:** _tbd_ (effort: high) · turn a hardcoded array into a composable registry; the foundation for every BYO-server card.

**Goal:** `buildLanguageServers()` stops being the only source of language servers. The registry becomes `builtins ++ catalog ++ user`, rebuildable at runtime, and the closed three-boolean settings model is replaced by one that scales to N servers. No new servers wired yet (WS15-13/14) — this card only opens the seams.

### Scope
- `src/main/services/lsp/serverRegistry.ts` — split `buildLanguageServers()` into `builtinLanguageServers(options)` (the current TS/Vue/rust-analyzer entries, which stay code-native because `PerRoot<T>` function values can't be serialized) plus a `mergeRegistries(...sources)` that applies later sources over earlier by `id`. Replace the memoised `cached` module global (`serverRegistry.ts:325`) with a rebuildable registry — `rebuildLanguageServers()` + a change event the manager subscribes to.
- `LanguageServerService.ts` — on registry change, dispose sessions whose config vanished or changed materially, and resync open documents against the new set. `this.registry` (`:858`) currently reads the lazy global; make it read the rebuildable one.
- **Settings model change** (`src/shared/settings/{types,defaults,metadata}.ts`): cut `editor.lsp.typescript` / `.vue` / `.rust`; add `editor.lsp.disabled: string[]` (server ids the user turned off). Keep `editor.lsp.{enabled,diagnostics,completions,hover,syncDelay}` as-is.
- Migration in the existing settings migration path: any of the three booleans persisted as `false` seeds its server id into `editor.lsp.disabled`. Old profiles must not error.
- Delete `LSP_LANGUAGE_SETTINGS` + `lspSettingForLanguage()` (`src/renderer/src/codemirror/lsp/client.ts:70-86`). The renderer can no longer know the language→server mapping statically.
- New IPC channel `lsp:languages` (invoke) returning the served language ids + their server ids, plus a `lsp:registryChanged` push. Preload bridge in `src/preload/`. The renderer pre-gate before `didOpen` reads this instead of the static map.
- `editor.lsp.disabled` is enforced in **main** (a disabled config is filtered out of the registry), not in the renderer — one gate, not two.
- Update `SettingsEditor.vue` + `useSettingsSearch` to drop the three removed controls (the replacement UI is WS15-15).

### Verify
- Unit: `mergeRegistries` override-by-id precedence; `editor.lsp.disabled` filtering; migration from each of the three legacy booleans (vitest, electron-free — [[vitest-no-electron-stub]]).
- Old profile with `editor.lsp.rust: false` boots clean and rust-analyzer stays off.
- Toggling a server id in `editor.lsp.disabled` at runtime disposes its sessions without a restart; re-enabling re-attaches open documents.
- TS / Vue / Rust intelligence is unchanged end-to-end (this card is a refactor, not a behavior change).
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-8. Foundation — blocks WS15-12/13/14/15. Serialize against other cards touching `src/main/ipc/` + preload (file-overlap rule). Branch `ws15/lsp-registry-open` cut from wherever WS15 lands. Push → in-review. Context: [[spec-codemirror-editor]] — no spec section covers BYO servers yet; write one as part of this card.
