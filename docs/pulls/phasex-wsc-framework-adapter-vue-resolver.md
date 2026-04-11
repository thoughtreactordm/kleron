# Phase X WS-C — Framework adapter seam + Vue component-name resolver

**Branch:** `phasex/wsc-framework-adapter-vue-resolver` → `main`
**Card:** [Framework adapter seam + Vue component-name resolver](https://www.notion.so/33c735a359b28196b629c5b7f7c2bff2)
**Phase:** Phase X — Builder Mode (sub-phase X.1, WS-C: CDP Bridge & Selection Store)

## Summary

Establishes the renderer-side framework adapter seam — the only place Vue-specific (or future Astro / React) logic is permitted on the renderer side of WS-C — and ships the Vue adapter against it. Enforces the charter §6.4 rule that the core store, resolver, and IPC layer stay framework-agnostic.

- **Adapter contract (`BuilderFrameworkAdapter`)** — A minimal interface with `framework: 'vue' | 'astro' | 'react'`, a `canHandle(source)` predicate, and an async `resolveComponentName(source)` method. Async from day one so future adapters that need to read SFC / JSX files off disk slot in without a contract bump, even though the v1.0 Vue adapter is pure path parsing.
- **Additive registry** — `registerBuilderAdapter` (dedupes by reference, safe for HMR), `resolveComponentName` (tries adapters in registration order, first non-null wins), and `initBuilderAdapters` (a single greppable registration site for the v1.0 adapter set). Not a Pinia store — the registry has no reactive state and this keeps the seam decoupled from Vue.
- **Vue adapter (`vueBuilderAdapter`)** — Claims `.vue` files; derives the component name from the file path via PascalCase-of-basename with the `index.vue` → parent-directory fallback (standard Vue convention). Handles kebab-case, snake_case, space-separated, camelCase, and already-PascalCase names. Future v1.5+ improvements (SFC parsing for `defineOptions`, re-exports) slot in behind the same return contract.
- **`enrichSelectedElement` helper** — Convenience that clones a `SelectedElement` with its `source.componentName` filled in via the adapter seam. Short-circuits when the plugin already populated `componentName` — the plugin is always more authoritative than post-hoc path lookup.
- **Wired into `useBuilder.buildStoreBridge`** — Inspect results from main are passed through `enrichSelectedElement` before landing in the store, so the rest of the renderer never has to think about adapter lookup. The composable layer is the only caller of the adapter seam; the store, the main-process resolver, and the IPC layer remain Vue-free.

## Commits

1. **feat(builder): add framework adapter seam + Vue component-name resolver** — New `src/renderer/src/services/builder-adapters/` folder with `index.ts` (contract + registry + `enrichSelectedElement` + `initBuilderAdapters`) and `vue.ts` (the Vue adapter + path-parsing helpers). Wires `enrichSelectedElement` into `useBuilder.buildStoreBridge` and calls `initBuilderAdapters()` on composable mount.

## Files Changed

- `src/renderer/src/services/builder-adapters/index.ts` — New. Defines `BuilderFrameworkAdapter` contract, `SourceBinding` type alias, module-scoped registry with `registerBuilderAdapter` / `clearBuilderAdapters` / `listBuilderAdapters`, the `resolveComponentName` lookup path with plugin-first short-circuit, the `enrichSelectedElement` convenience, and `initBuilderAdapters` (the only call site that imports `./vue`).
- `src/renderer/src/services/builder-adapters/vue.ts` — New. `vueBuilderAdapter` export, path-parsing helpers (`splitPath`, `stripVueExtension`, `toPascalCase`, `deriveComponentNameFromPath`), and an `_internal` test-export for the pure helpers.
- `src/renderer/src/composables/useBuilder.ts` — Imports `enrichSelectedElement` + `initBuilderAdapters`; `buildStoreBridge.inspectNode` now enriches both pointed and editable `SelectedElement` (in parallel via `Promise.all` for the diverged case); `useBuilder()` calls `initBuilderAdapters()` on mount.

## Test Plan

- [ ] Open a Vue/Vite project in a worktree and pick an element whose source binding has no pre-populated `componentName` — verify the PickerHud selection badge shows the PascalCase-of-basename component name (e.g. `MyButton` for `MyButton.vue`).
- [ ] Pick an element inside an `index.vue` file — verify the component name derives from the enclosing directory (e.g. `views/Search/index.vue` → `Search`).
- [ ] Pick an element whose source binding already has `componentName` populated by the vite plugin — verify the adapter is a no-op and the plugin-supplied name is preserved.
- [ ] Grep `src/renderer/src/stores/builder.ts`, `src/main/builder/resolve-editable-ancestor.ts`, and the IPC layer for any Vue-specific imports — confirm zero matches (reviewer rule: only `builder-adapters/index.ts` and `builder-adapters/vue.ts` may import Vue knowledge).
- [ ] Verify `vueBuilderAdapter.canHandle` returns `false` for non-`.vue` file paths (e.g. `.tsx`, `.astro`) so future adapters are not pre-empted.
- [ ] Confirm `npm run typecheck` passes with no regressions.
