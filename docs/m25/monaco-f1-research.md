# Research: Unifying the AllUrBase Command Palette with Monaco's F1 Quick Command

**Card:** [M25-6 Research: Unify Command Palette with Monaco F1](https://www.notion.so/34c735a359b2812f8cc3cdf6cef705de)
**Branch:** `m25/wsa-monaco-f1-spike`
**Status:** Research / spike — no production code expected
**Date:** 2026-04-25

---

## TL;DR

**Feasibility:** ✅ Fully feasible.

**Recommended approach:** **Hybrid — F1 routes to AllUrBase's palette in "editor scope" mode; Monaco's built-in `editor.action.quickCommand` is replaced.** The unified palette dynamically pulls Monaco actions from the focused editor via `editor.getSupportedActions()` and merges them into the existing command list with a new `Editor` category.

**Effort estimate:** ~2.5–3 dev-days for a polished implementation, broken down below.

**Key insight:** Monaco exposes everything we need — `editor.getSupportedActions()`, `monaco.editor.addEditorAction()` (global registration across all editor instances), and `monaco.editor.addKeybindingRule()`. We do not need to touch private APIs (`StandaloneServices`, `IQuickInputService`).

---

## Research Questions Answered

### Q1. Can Monaco actions be injected into AllUrBase's custom palette?

**Yes.** Each `IStandaloneCodeEditor` exposes `getSupportedActions(): IEditorAction[]`. Each `IEditorAction` carries:

```ts
interface IEditorAction {
  readonly id: string                // e.g. "editor.action.formatDocument"
  readonly label: string             // localized display label
  readonly alias: string             // english fallback (good for fuzzy match)
  readonly metadata: ICommandMetadata | undefined
  isSupported(): boolean             // gates by current editor state / context keys
  run(args?: unknown): Promise<void>
}
```

This is the **same enumeration Monaco's own F1 palette uses** (`monaco-editor/esm/vs/editor/contrib/quickAccess/browser/commandsQuickAccess.js:19`), so we get parity for free.

We adapt these into our existing `Command` shape via a thin mapper:

```ts
function monacoActionToCommand(action: IEditorAction): Command {
  return {
    id: action.id,
    label: action.label || action.alias,
    category: 'Editor',
    action: () => { void action.run() },   // fire-and-forget; Monaco actions are async
    icon: 'i-lucide-code-2',
  }
}
```

### Q2. Can app-level commands be injected into Monaco's F1 palette?

**Yes, but not the recommended direction.** Two paths exist:

1. **`monaco.editor.addEditorAction(descriptor)`** — global registration; the action appears in F1 on every editor instance. Returns a disposable.
2. **`editor.addAction(descriptor)`** — per-instance registration (already used at `CodeTab.vue:232` for `allurbase.pinToChat`).

**Why we don't recommend this direction:**
- Monaco's F1 only fires when an editor has DOM focus. Commands like `panel:focus-chat` are useless inside Monaco's palette because chat focus would steal away from the editor anyway, and the keybinding column won't render correctly for app-level shortcuts.
- We'd be exposing a **second** command surface visible only inside an editor — confusing ("why do I see Toggle Terminal here but not in Ctrl+Shift+P?" doesn't happen, but the inverse does, and it splits muscle memory).
- Monaco's palette UI is themed by Monaco itself and diverges from our Nuxt UI palette aesthetic. Maintaining two command surfaces would mean two UIs to keep in sync.

**Conclusion:** route F1 → our palette, not the other way around.

### Q3. Can both share a single UI overlay?

**Yes, and they should.** We replace Monaco's F1 quick command with our own palette:

```ts
// monaco.ts (during init, after themes are registered)
monaco.editor.addKeybindingRule({
  keybinding: monaco.KeyCode.F1,
  command: '-editor.action.quickCommand',   // unbind Monaco's default
})
```

…and bind F1 inside `defineShortcuts()` in `App.vue` (or a per-editor `editor.addCommand(monaco.KeyCode.F1, ...)` handler in `CodeTab.vue` / `DiffTab.vue` if we want it scoped strictly to editor focus).

Two open behavioural choices to confirm with the user:

| Choice | F1 behaviour | Ctrl+Shift+P behaviour |
| ------ | ------------ | ---------------------- |
| **A. F1 = scoped editor mode** *(recommended)* | Opens palette filtered to `Editor` category (Monaco actions for the focused editor only) | Opens palette in normal command mode (all categories, including `Editor` if an editor is focused) |
| **B. F1 = same as Ctrl+Shift+P** | Identical aliases; F1 is just a second hotkey | Same |

Recommendation: **A.** Users coming from VS Code expect F1 to surface editor actions; Ctrl+Shift+P is the canonical "all commands" key. This also reduces noise — Monaco contributes ~150–200 actions per editor.

### Q4. API surface

| API | Verified at | Use |
| --- | ----------- | --- |
| `editor.getSupportedActions()` | `editor.api.d.ts:2706` | Enumerate Monaco actions of the focused editor |
| `editor.getAction(id)` | `editor.api.d.ts:6233` | Look up a specific action (e.g. to invoke `editor.action.formatDocument` from elsewhere) |
| `editor.addAction(descriptor)` | `editor.api.d.ts:1419` (already used at `CodeTab.vue:232`) | Per-instance custom action |
| `monaco.editor.addEditorAction(descriptor)` | `editor.api.d.ts:1003` | **Global** action across all standalone editors (one call, all instances) |
| `monaco.editor.addKeybindingRule({keybinding, command, when})` | `editor.api.d.ts:1018` | Globally rebind/unbind a keybinding (e.g. unbind F1 from Monaco's palette) |
| `editor.addCommand(keybinding, handler, context?)` | `editor.api.d.ts:1419` (already used at `CodeTab.vue:230` for Ctrl+S) | Per-instance keybinding |
| `IEditorAction.isSupported()` | `editor.api.d.ts:2601` | Filter out actions invalid in current state (e.g. selection-only actions when nothing is selected) |
| `editor.trigger(source, handlerId, payload)` | (used at `DiffTab.vue:132`) | Programmatically fire a built-in action |

We do **not** need `StandaloneServices.get(IQuickInputService)` — that's a private API and our public-API path covers every requirement.

### Q5. Performance & UX concerns

| Concern | Mitigation |
| ------- | ---------- |
| **Action volume** — Monaco contributes ~150–200 actions per editor, dominating the list | F1 mode = `Editor`-only. Ctrl+Shift+P shows a curated allowlist of Monaco actions (or hides them behind `>edit ` prefix). Use `IEditorAction.isSupported()` to drop currently-invalid ones. |
| **Per-keystroke filter cost** — current `CommandPalette.vue:140-147` is `Array.prototype.filter` on a substring match | Fine for ≤500 entries (already validated by Nuxt UI's own command palette). If profiling shows lag, switch to fzf-style scoring later. Out of scope for this spike. |
| **Command shape mismatch** — our `Command.action: () => void` is sync; `IEditorAction.run()` returns `Promise<void>` | Wrap with `() => { void action.run() }`. No interface change required. (Optional: widen to `() => void \| Promise<void>` for cleaner typing.) |
| **Multiple editor instances** — each `CodeTab` has its own `IStandaloneCodeEditor` (per `code.ts:8-12` registry) | Resolve "active editor" lazily on palette open via the existing `codeStore.editorRefs` map. Track focus via Monaco's `onDidFocusEditorWidget` to keep an `activeEditorId` ref. |
| **DiffEditor** — `IStandaloneDiffEditor.getSupportedActions()` exists (`delegatingEditorImpl.js:94`) and delegates to the modified editor | Treat diff editors the same as code editors — call `diffEditor.getSupportedActions()`. |
| **Keybinding display** — Monaco's F1 shows shortcuts; ours does not yet | Already in `Command.shortcut` field; just needs to render in the palette row. Out of scope for this spike but called out for follow-up. |
| **Action ID collisions** | Monaco namespaces with `editor.action.*` and `editor.fold*`; ours use `panel:`, `view:`, `layout:`, `context:`, `preview:`. **No collisions.** |
| **Disposal** — switching tabs, closing editors must not orphan registered actions | `editor.addAction` returns `IDisposable`; already disposed implicitly when the editor is disposed. Our F1-binding rule is global so it survives editor lifetime. |

---

## Approaches Evaluated

### Approach A — App palette only, replace Monaco F1 ✅ recommended
- Unbind `editor.action.quickCommand` via `addKeybindingRule({ keybinding: F1, command: '-editor.action.quickCommand' })`.
- Bind F1 in `App.vue` shortcuts to open our palette in `editor` scope mode.
- Adapter `monacoActionsToCommands(editor)` produces `Command[]` from `editor.getSupportedActions()` lazily on palette open.
- Track focused editor via Monaco's `onDidFocusEditorWidget` event.

**Pros:** single UI, single keybinding system, single styling pass, no per-editor registration.
**Cons:** lose Monaco's built-in scoring (substring match is good enough for now).

### Approach B — Keep both palettes; just match visuals
- Don't merge — F1 stays Monaco's palette, Ctrl+Shift+P stays ours.
- Re-theme Monaco's palette via `defineTheme` color tokens to match Nuxt UI.

**Pros:** zero merge risk; Monaco's scoring stays.
**Cons:** two distinct UIs forever; users still need to know which key surfaces which commands; doesn't satisfy the card's "unify" intent.

### Approach C — Inject app commands into Monaco's F1
- Use `monaco.editor.addEditorAction()` to register every app command as a Monaco editor action.

**Pros:** F1 inside an editor surfaces everything.
**Cons:** Ctrl+Shift+P (when editor unfocused) still needs a separate UI; we'd be maintaining both palettes' contents in sync; Monaco's palette UI doesn't match our Nuxt UI design language; rejected.

---

## Recommended Implementation Plan (if greenlit)

> **Out-of-scope for this card** — the card is research-only. Including the plan so future-milestone planning can pick it up immediately.

### 1. Unbind Monaco's F1 globally (~30 min)
- `src/renderer/src/monaco.ts`: after loader config, call `monaco.editor.addKeybindingRule({ keybinding: monaco.KeyCode.F1, command: '-editor.action.quickCommand' })`.

### 2. Add `Editor` category to the command system (~20 min)
- Extend `CommandCategory` union in `src/shared/commands.ts:17-28`.
- No seed entries — actions are produced lazily by the adapter.

### 3. Track active editor (~1 hr)
- Add `activeEditorId: Ref<string | null>` to `useCodeStore` (or a small `useActiveEditor` composable).
- In `CodeTab.vue:onEditorMount`, wire `editor.onDidFocusEditorWidget(() => setActive(props.tab.id))`.
- Mirror in `DiffTab.vue` for diff editors.

### 4. Build the Monaco→Command adapter (~2 hrs)
- New file `src/renderer/src/composables/useMonacoCommands.ts`:
  - Reads active editor from store.
  - Calls `editor.getSupportedActions()`, filters by `isSupported()`.
  - Maps to `Command[]` with category `Editor`, async-wrapped `action`.
  - Exposes a computed merged command list to `CommandPalette.vue`.

### 5. Wire palette modes (~2 hrs)
- Extend `CommandPalette.vue` mode union to `'file' | 'command' | 'editor'`.
- F1 keybinding (in `App.vue` shortcuts) opens `mode: 'editor'` — palette pre-filters to `category === 'Editor'`.
- Ctrl+Shift+P unchanged — full list, includes `Editor` if an editor is focused.
- Add the `commandPalette.editorMode` shortcut key to `src/shared/shortcuts.ts:24-39` (default `f1`).

### 6. (Optional polish) Render keybinding column in palette row (~1 hr)
- `Command.shortcut` already populated; UCommandPalette item slot has room.

### 7. Testing (~2 hrs)
- Manual: F1 in EditorPanel → editor actions only; Ctrl+Shift+P → all + editor; F1 with no editor open → opens Editor mode but list is empty (graceful empty state).
- Multiple tabs: switching tabs updates active editor; F1 surfaces correct action set.
- Diff editor: F1 surfaces diff-aware actions (Next/Previous Difference, etc.).
- Settings rebinding F1 to empty unbinds cleanly.

**Total:** ~2.5–3 dev-days.

---

## Decision (proposed)

**Proceed with Approach A in a future M2.5 phase**, after the current WS-A spikes complete. The work is bounded, low-risk, and satisfies the card's "unify" intent without the maintenance cost of running two palettes.

---

## Open Questions for Product/UX

1. **F1 scope:** Confirm Approach A's F1 = "Editor mode" preference. Alternative is F1 = same as Ctrl+Shift+P.
2. **Editor actions in Ctrl+Shift+P:** Should Monaco actions appear in the unified list when an editor is focused, or only behind F1 / a `>edit ` prefix? Current recommendation: appear, but ranked below app commands.
3. **Curation:** Do we want a denylist of Monaco actions that are useless in our context (e.g. `editor.action.refactor` when no language server is connected)? Defer until usage data shows noise.
4. **Disposal of focus tracking:** We need to clean up the `onDidFocusEditorWidget` listener in `CodeTab.vue:onUnmounted` — verify the unmount handler exists and add disposal there.

---

## References

### Codebase

- `src/renderer/src/components/CommandPalette.vue` — palette UI (modes, search)
- `src/renderer/src/composables/useCommandRegistry.ts` — singleton registry
- `src/shared/commands.ts:17-38` — `CommandCategory`, `Command` type, seed catalog
- `src/shared/shortcuts.ts:24-39` — keybinding defaults
- `src/renderer/src/monaco.ts` — Monaco loader config
- `src/renderer/src/components/code/CodeTab.vue:221-290` — `onEditorMount`, existing custom actions/commands
- `src/renderer/src/components/code/DiffTab.vue:83-132` — diff editor mount + `editor.trigger` example
- `src/renderer/src/stores/code.ts:8-12` — module-level editor refs registry

### Monaco

- `node_modules/monaco-editor/esm/vs/editor/editor.api.d.ts:2596-2603` — `IEditorAction`
- `…/editor.api.d.ts:1003` — `monaco.editor.addEditorAction()`
- `…/editor.api.d.ts:1018` — `monaco.editor.addKeybindingRule()`
- `…/editor.api.d.ts:2706` — `IStandaloneCodeEditor.getSupportedActions()`
- `…/editor.api.d.ts:1236-1419` — `IActionDescriptor`, `addAction`, `addCommand`
- `…/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js:53` — `editor.action.quickCommand` is the F1 default
- `…/contrib/quickAccess/browser/commandsQuickAccess.js:19` — Monaco's own F1 reads from `getSupportedActions()`
