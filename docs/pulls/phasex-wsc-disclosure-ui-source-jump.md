# Phase X WS-C — Two-element disclosure UI + source jump to CODE

**Branch:** `phasex/wsc-disclosure-ui-source-jump` → `main` (stacks on `phasex/wsc-element-picker`)
**Card:** [Implement two-element disclosure UI + source jump to CODE](https://www.notion.so/33c735a359b28144821eef12334d329a)
**Phase:** Phase X — Builder Mode (sub-phase X.1, WS-C: CDP Bridge & Selection Store)

## Summary

Extends `PickerHud.vue` with the charter §V3 divergence disclosure ("you selected X, editable at Y") in plain language, surfaces the unbindable state when the resolver walk reaches the root without a source binding, and routes source jumps through Monaco at the exact `(line, column)` from `data-allurbase-source`. Forces the CODE view open on jump (resolved OQ-8).

- **Four exclusive disclosure states in `PickerHud.vue`** — Picker-active hover readout; converged-bindable compact badge; diverged two-element disclosure (`"You selected <tag>. Editable at file:line"`); unbindable ("no editable source in your project"). The `unbindable` computed matches the resolver's collapse rule: `sel.converged && sel.editable.source === null`. An `Open in CODE` button appears on converged and diverged states and is disabled when `canJumpToSource` is false.
- **Source-jump reveal on Monaco** — `code.ts` gains `revealIn(tabId, line, column)` and `consumePendingReveal(tabId)` actions. When Monaco is already registered for the tab, `revealIn` calls `revealPositionInCenter` + `setPosition` + `focus` immediately. When it isn't, the position is stashed on the tab as `pendingReveal` and consumed by `onEditorMount` once the editor mounts — so source-jumping into a file with no open tab Just Works.
- **`CodeTab` type extended** — Adds optional `pendingReveal: { line, column } | null` so the stash survives the synchronous open → mount gap without needing a side channel.
- **`useFileOpen` accepts `{ reveal }`** — New `OpenFileOptions` interface with `preview?` and `reveal?`. The composable forwards `reveal` into `codeStore.openFile` and then unconditionally `router.push('/code')` — per the WS-C resolved OQ-8, source jump is explicit user intent and should force the view switch.
- **`useBuilder` `jumpToSource` handler plumbs line/column** — Replaces the prior `openFile(source.file)` stub with `openFile(source.file, { reveal: { line: source.line, column: source.column } })`. The TODO note in `useBuilder` is gone.
- **`PickerHud.vue` file-path formatting** — Keeps the last two path segments (e.g. `views/Search.vue` instead of bare `Search.vue`) to match the charter's example copy, and prefixes `componentName ·` when the adapter seam populated it.
- **Pointed tag extraction** — For the divergence disclosure, the pointed element's tag is pulled from the bare `domPath` prefix (stripping `.class` / `#id` suffixes) so the UI reads "You selected `<input>`" instead of "`<input.ucp-input>`".

## Commits

1. **feat(builder): add resolveEditableAncestor walk-up resolver** — (from the stacked `phasex/wsc-resolve-editable-ancestor` branch).
2. **feat(builder): add element picker mode (CDP Overlay + PickerHud)** — (from the stacked `phasex/wsc-element-picker` branch).
3. **feat(builder): add two-element disclosure UI + source jump to CODE** — Extends `PickerHud.vue` with the four-state disclosure template, adds `revealIn` / `consumePendingReveal` to the code store, extends `CodeTab` with `pendingReveal`, wires `CodeTab.vue` to consume the reveal on mount, extends `useFileOpen` with the `reveal` option, and updates `useBuilder`'s jump handler to pass the coordinates through.

## Files Changed

- `src/renderer/src/components/build/PickerHud.vue` — Rewrites the template with the four exclusive disclosure states. New computeds: `diverged`, `unbindable`, `canJumpToSource`, `pointedDescriptor`, `editableDescriptor`. Helpers: `formatSource`, `extractFileBasename`. `Open in CODE` button wired to `store.jumpToSource('editable')`.
- `src/renderer/src/composables/useBuilder.ts` — `jumpToSource` handler now calls `openFile(source.file, { reveal: { line: source.line, column: source.column } })`. TODO comment removed.
- `src/renderer/src/composables/useFileOpen.ts` — New `OpenFileOptions` interface (`preview`, `reveal`). Forwards `reveal` into `codeStore.openFile` and keeps the unconditional `router.push('/code')` so source jump always forces the CODE view.
- `src/renderer/src/stores/code.ts` — `openFile` accepts `{ reveal }` and stashes it on the created tab as `pendingReveal`; calls `revealIn` directly when re-activating an already-open tab. New `revealIn(tabId, line, column)` action (applies immediately when editor is registered, stashes otherwise). New `consumePendingReveal(tabId)` action (applies + clears on demand).
- `src/renderer/src/components/code/CodeTab.vue` — After `codeStore.registerEditor`, calls `codeStore.consumePendingReveal(props.tab.id)` so a freshly-mounted Monaco picks up any stashed reveal position.
- `src/renderer/src/types/code.ts` — `CodeTab` gains optional `pendingReveal: { line: number; column: number } | null`.

## Test Plan

- [ ] Pick an element whose own `data-allurbase-source` is present (converged case) — verify the compact badge renders `ComponentName · path/File.vue:line` (or the path only when componentName is not populated).
- [ ] Click the `Open in CODE` button on a converged selection — verify the CODE view opens the file and Monaco lands on the exact `(line, column)` with the cursor focused.
- [ ] Pick an element inside a library component whose editable ancestor is a consumer site (divergence case) — verify the HUD shows `"You selected <tag>. Editable at dir/File.vue:line"` in plain text with a `git-branch` icon.
- [ ] Click `Open in CODE` on the divergent selection — verify the jump lands at the **editable** target position, not the pointed element.
- [ ] Pick a third-party HTML element with no editable source anywhere in its chain — verify the HUD shows the unbindable message (`"This element has no editable source in your project..."`) with the `unlink` warning icon, and the `Open in CODE` button is absent (or disabled — the diverged template's disabled branch does not render in this state).
- [ ] Source-jump to a file that already has an open CodeTab — verify the cursor reveals immediately without flicker.
- [ ] Source-jump to a file that has no open tab — verify the tab opens and the cursor lands on the correct line once Monaco mounts (the `pendingReveal` path).
- [ ] From the SPEC or CHAT view, source-jump to a selection — verify the router forces navigation to `/code` (resolved OQ-8).
- [ ] Confirm `npm run typecheck && npm run build` pass clean.
