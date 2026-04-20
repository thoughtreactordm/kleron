# Phase 1: Complete Phase 2.9 — Research

## Summary

All 10 requirements in this phase are net-new feature work on top of a well-established codebase. The four feature areas (Command Palette, Terminal improvements, Insights Mode, and Ollama integration) share a common dependency: Ollama infrastructure (OLLA-01/02) must land first because INSG-02, TERM-04, and CMMT-01 all call Ollama. The biggest unknowns are the pane-split layout refactor (TERM-02/03) — a structural change to the most stateful component in the app — and the Ollama auto-start/polling logic, which involves cross-process coordination. All other requirements are additive and confined to specific files.

---

## Requirement Areas

### CMND-02: Command Palette

**Current state**

The infrastructure is fully in place and requires only a UI component:

- `src/shared/shortcuts.ts` already defines `commandPalette.toggle` (`ctrl_shift_p`) and `commandPalette.fileSearch` (`ctrl_p`) with defaults.
- `useCommandRegistry.ts` is complete — `commands` ref is populated from `COMMAND_SEED` with resolved shortcuts. It is not yet consumed by any component.
- `App.vue` uses `defineShortcuts` with a reactive computed map; new keybindings follow the exact same pattern already used for `terminal.toggle`, `fileExplorer.toggle`, etc.
- No `CommandPalette.vue` component exists yet — it must be created.

**Key files**

- Create: `src/renderer/src/components/CommandPalette.vue`
- Modify: `src/renderer/src/App.vue` — register component, add `ctrl_p` / `ctrl_shift_p` bindings, pass open state
- Reference: `src/renderer/src/composables/useCommandRegistry.ts` — `commands` ref
- Reference: `src/shared/commands.ts` — `Command` type, `COMMAND_SEED`
- Reference: `src/shared/shortcuts.ts` — shortcut action IDs already registered

**Approach**

`UModal` wrapping `UCommandPalette`. The component holds an `isOpen` ref and a `searchTerm` ref. `v-model:search-term` is watched; if the term starts with `>` switch to command `groups` (from `useCommandRegistry`), otherwise use file search `groups`. File listing requires a `window.api.readDirectory`-style walk of the project — this can be done on open by calling `window.api.readDirectory` recursively (already available in the preload), or more efficiently, by using the flat `fs:readDirectory` IPC in a breadth-first pass. File results are filtered/sorted by Fuse.js (bundled in Nuxt UI `UCommandPalette`). File selection routes by extension: `.md`/`.spec` → Spec view, code files → `codeStore.openFile` → `/code` route.

**Risks**

- File tree walk on open: no recursive file listing IPC exists — need to either walk the tree level by level via existing `readDirectory` IPC or add a new `fs:listAllFiles` IPC. The latter is cleaner and avoids N round trips. This is a new IPC handler needed in `src/main/index.ts` and preload bridge.
- `UCommandPalette` API must be verified via `mcp__nuxt-ui-remote` before implementing — confirmed available but exact `groups` prop shape needs checking.
- The `>` prefix mode switch: `v-model:search-term` on `UCommandPalette` must accept the full string including `>` and stripping must happen when building the query sent to Fuse. Confirm that `UCommandPalette` exposes `search-term` as a two-way bind.

---

### TERM-01/TERM-02/TERM-03/TERM-04: Terminal Improvements

#### TERM-01: Padding + Fit-on-Show

**Current state**

`TerminalTab.vue` initializes xterm with settings from `useSettingsStore`. There is no `terminal.padding` key in `src/shared/settings/schema.ts` yet. The `fit()` function exists in `TerminalTab.vue` and is already called on `onMounted` and via `ResizeObserver`. The fit-on-show issue is that when the terminal panel is toggled open or a tab is switched back to after being hidden, xterm does not see a size change (the element already has dimensions from before being hidden) so `ResizeObserver` does not fire. The `unmount-on-hide="false"` on `UTabs` in `TerminalPanel.vue` keeps xterm alive but prevents re-trigger of `onMounted`.

**Key files**

- Modify: `src/shared/settings/schema.ts` — add `terminal.padding` (number, default ~4px)
- Modify: `src/renderer/src/components/TerminalTab.vue` — apply padding from settings; add explicit `fit()` trigger on tab visibility change
- Modify: `src/renderer/src/views/Settings.vue` — add padding control in Terminal section
- Modify: `src/renderer/src/components/TerminalPanel.vue` — after TERM-03 this becomes a per-pane component, but the tab-switch fit trigger lives here

**Approach**

Add `terminal.padding` to the schema and apply it as `term.options.padding` inside `TerminalTab.vue`'s `settingsWatcherStop` watchEffect. For the fit-on-show fix: the tab switching event in `TerminalPanel.vue` calls `terminalStore.setActive(id)` via `onTabSelect`. A `watch` on `terminalStore.activeTabId` inside `TerminalTab.vue` (filtered to own tab ID) that calls `fit()` in `nextTick` is the reliable trigger. Alternatively, the panel toggle (store.isTerminalPanelOpen) can be watched. The `terminalStore.pendingFocusTabId` watch already exists and fires on panel open — `fit()` can be called there too.

**Risks**

- xterm's `padding` option is `ITerminalOptions.padding` — verify it is the correct property name in xterm 5.x (not all versions expose it as a top-level option; some use `theme.padding`). Check xterm 5.3.0 API.

---

#### TERM-02/TERM-03: Terminal Store Pane Refactor + Split UI

**Current state**

The terminal store (`src/renderer/src/stores/terminal.ts`) uses a flat model: `tabs: TerminalTab[]`, `activeTabId`, `pendingFocusTabId`. Every consumer of the store must be updated. The current `TerminalPanel.vue` renders all tabs in a single `UTabs` — it becomes a single-pane component.

**Key files**

- Modify: `src/renderer/src/types/terminal.ts` — add `TerminalPane` type
- Modify: `src/renderer/src/stores/terminal.ts` — replace flat model with `panes: TerminalPane[]`; add `activePaneId`; add `addPane`, `closePane`, `splitPane` actions; update all existing actions to be pane-scoped
- Modify: `src/renderer/src/components/TerminalPanel.vue` — becomes single-pane tab UI (props: `paneId`)
- Create: `src/renderer/src/components/TerminalPaneGroup.vue` — 1–3 panes in horizontal flex with drag handles
- Modify: `src/renderer/src/App.vue` — replace `<TerminalPanel />` with `<TerminalPaneGroup />`; update `handleCloseTab` which reads `terminalStore.activeTabId` directly
- Modify: `src/renderer/src/composables/useKickoff.ts` — calls `terminalStore.openTab(...)` — must become pane-aware (opens in active pane)
- Modify: `src/renderer/src/reviewBridgeHandler.ts` — references `terminalStore` tabs array directly

**Approach**

`TerminalPane` type: `{ id: string, tabs: TerminalTab[], activeTabId: string | null }`. The store gains `panes: TerminalPane[]` and `activePaneId`. Existing `openTab` adds a tab to the active pane (creating pane 0 if none). `closeTab` removes from its pane; if that pane has no tabs remaining the pane auto-closes. `killAll` iterates all panes. `appendOutput` searches all panes. `runningAgentCount` searches all panes.

`TerminalPaneGroup.vue`: `flex flex-row h-full` container. Each pane gets `TerminalPanel` component (now accepting `paneId` prop). Between panes: a `4px` wide drag handle `div` with `mousedown` → sets `isResizing`, tracks delta, updates pane widths stored as a `widths: number[]` reactive array. Panes start at equal `100/n %`. On pane close, remaining panes recalculate to fill.

Split button `+` in the panel header (shared TerminalPaneGroup header, or per-pane header — context doc says TerminalPaneGroup header has a `+` split button). Each pane's tab bar shows its own `×` close control.

**Risks**

- This is the highest-complexity item. The store refactor touches multiple consumer files. The risk is missing a consumer that directly accesses `store.tabs` or `store.activeTabId`. A grep of all store references before implementing is essential.
- Pane drag handle resize: CSS flex width resizing without a library requires manual mouse tracking. The existing terminal panel vertical resize in `App.vue` can serve as a direct pattern reference.
- `UTabs` `unmount-on-hide="false"` means all xterm instances stay alive — pane splits don't cause xterm remounts, which is correct behavior.
- The `exitListenerUnsub` singleton in the store (wired once for all tabs) is fine as-is — the single listener covers all panes.

**Terminal Store Consumer Audit Needed**

Files that directly read `terminalStore.tabs`, `terminalStore.activeTabId`, or `terminalStore.pendingFocusTabId`:

- `terminal.ts` itself
- `TerminalPanel.vue` — full rewrite as pane component
- `TerminalTab.vue` — reads `terminalStore.tabs.find(id)` and `terminalStore.pendingFocusTabId`
- `App.vue` — `handleCloseTab` reads `terminalStore.activeTabId`
- `useKickoff.ts` — calls `terminalStore.openTab`
- `reviewBridgeHandler.ts` — reads `terminalStore.tabs`
- `BottomBar.vue` — likely reads `runningAgentCount`

---

#### TERM-04: Terminal Tab Naming

**Current state**

Tab titles are set once in `openTab()` as `'PowerShell'` or `'Bash'` and never updated. The `appendOutput` action buffers PTY output. No heuristic parsing of PTY output exists yet.

**Key files**

- Modify: `src/renderer/src/stores/terminal.ts` — `appendOutput` calls heuristic parser; after 15s debounce calls Ollama fallback
- Create or modify: `src/renderer/src/utils/stdoutParser.ts` — add `parseTabTitle(output: string): string | null` heuristic
- Modify: `src/renderer/src/components/TerminalPanel.vue` (post-TERM-03, the per-pane version) — double-click tab to inline rename
- Depends on: OLLA-01/02 (Ollama composable for fallback naming)

**Approach**

Heuristic: regex patterns on PTY output looking for common CLI commands and prompts. Examples: detect `npm run <script>` → "npm: \<script\>", `python <file>` → "python: \<file\>", `git <subcommand>` → "git \<sub\>". After the heuristic window (15s without a match), send the last N chars of `outputBuffer` to Ollama via `useOllama` for a 2–4 word label. Manual double-click rename: add a `manualTitle` field to `TerminalTab` type; when set, skip heuristic/Ollama updates.

**Risks**

- TERM-04 depends on OLLA-01/02. Must be implemented after Ollama infrastructure.
- PTY output contains ANSI escape sequences — stripping them before heuristic matching and before sending to Ollama is required. A lightweight ANSI strip regex is sufficient.

---

### INSG-01/INSG-02: Insights Mode

**Current state**

`FileExplorer.vue` has a sparkles button that calls `onInsightsClick()` — currently shows a toast stub. `FileTreeNode.vue` renders tree nodes without any filtering or highlight state. No Insights store exists.

**Key files**

- Create: `src/renderer/src/stores/insights.ts` — Pinia store with `InsightView` type, `activeView`, `savedViews`; persists via `storeGet`/`storeSet` IPC
- Create: `src/renderer/src/components/InsightsPopover.vue` — query input, saved views list, active view badge, clear button
- Modify: `src/renderer/src/components/FileExplorer.vue` — replace toast stub with `InsightsPopover` open state; pass `activeView` to file tree rendering
- Modify: `src/renderer/src/components/FileTreeNode.vue` — consume `showOnly` (hide files not in list) and `highlight` (add primary color indicator) from injected/props Insights state
- Depends on: OLLA-01/02 (for INSG-02 Ollama call)

**Approach**

InsightView type: `{ name: string, showOnly: string[], highlight: string[] }`. The store exposes `activeView: InsightView | null`, `savedViews: InsightView[]`, `activate(view)`, `deactivate()`, `saveView(view)`.

For persistence: on store init, call `window.api.storeGet('insights.savedViews')` and hydrate `savedViews`. On change, call `window.api.storeSet(...)`.

`InsightsPopover.vue`: a `UPopover` anchored to the sparkles button in FileExplorer. Contains a `UInput` for the natural language query, a "Run" button (triggers Ollama call — INSG-02), a list of saved views as clickable items, and a clear/deactivate action.

For INSG-02 (Ollama call): use `useOllama` composable (OLLA-02) with the `insights` feature model override. Prompt includes the query + the full file listing from `readDirectory`. Response is parsed as JSON `{ name, showOnly, highlight }`.

FileTreeNode filtering: `FileExplorer.vue` `provide`s `insightsActive` computed (from insights store) to descendants. `FileTreeNode.vue` injects it and uses `v-if` based on `showOnly` membership and adds a color class for `highlight`.

**Risks**

- The file tree listing sent to Ollama could be very large for big projects. Need to flatten only non-excluded files (respecting `explorer.excludePatterns`). A flat path list rather than a tree structure is sufficient.
- INSG-02 depends on OLLA-01/02 being complete.
- Filtering the file tree at the `FileTreeNode` level is the right approach but requires care: a directory whose all children are excluded should itself be hidden. This means the `showOnly` filter check must look at whether any descendant is in `showOnly`, not just the node itself.

---

### OLLA-01/OLLA-02 + CMMT-01: Ollama + Commit Draft

#### OLLA-01: OllamaService (main process)

**Current state**

No Ollama integration exists. No Ollama npm package is installed. The Ollama REST API (at `http://localhost:11434`) is the standard interface — no npm SDK is required; `fetch` or Node's `http` module works. The main process pattern for services is established: `src/main/services/SettingsService.ts` is the reference — a class instantiated as a singleton, registered in `src/main/index.ts`, IPC handlers in a separate `src/main/ipc/` file.

**Key files**

- Create: `src/main/services/OllamaService.ts` — `generate(prompt, model, opts)`, `chat(messages, model, opts)`, `listModels()`, streaming via IPC push, auto-start `ollama serve`, polling
- Create: `src/main/ipc/ollamaHandlers.ts` — registers IPC channels (`ollama:generate`, `ollama:chat`, `ollama:listModels`, `ollama:stream-chunk`, `ollama:stream-end`)
- Modify: `src/main/index.ts` — import and call `registerOllamaHandlers()`
- Modify: `src/preload/index.ts` — add `ollama.*` API entries
- Modify: `src/preload/index.d.ts` — add `ollama.*` type declarations

**Approach**

`OllamaService` uses Node's built-in `http` module (or `undici`/`fetch` in Electron's Node context) to call Ollama REST endpoints. No npm package needed. Key endpoints:

- `POST /api/generate` — single-turn completion
- `POST /api/chat` — multi-turn chat
- `GET /api/tags` — list models
- All support `stream: false` for simple non-streaming use (sufficient for all Phase 2.9 callers)

Auto-start: on connection failure, spawn `ollama serve` via `child_process.spawn` (detached, stdio: 'ignore'). Poll `GET /api/tags` every 500ms for up to 5s. If ready, retry the original request. If timeout, reject with a typed `OllamaNotReadyError`.

IPC channels: `ollama:generate` (invoke, non-streaming), `ollama:chat` (invoke, non-streaming), `ollama:listModels` (invoke). Streaming can be a `send`-based push if needed later, but Phase 2.9 callers (Insights, tab naming, commit draft) all use non-streaming.

**Risks**

- Ollama uses `fetch` / streaming JSON — in Electron's main process (Node.js), `fetch` is available in Node 18+. Electron 39 includes Node 22, so `fetch` is available natively.
- `ollama serve` spawn: on Windows, the executable is `ollama.exe`. Must handle `ENOENT` (Ollama not installed) separately from connection refusal (Ollama not running). The error handling for "model not found" returns a specific HTTP 404 from Ollama's API.
- The `baseUrl` setting must be read from the settings service at call time (not cached), so users can change it without restart.

---

#### OLLA-02: Settings Keys + useOllama Composable

**Current state**

No Ollama keys exist in `src/shared/settings/schema.ts`. The Settings view has sections for "Agents" and "MCP" with placeholder content. The `SettingsGroup` type does not include `'ai'` — it will need a new group or reuse of `'general'`.

**Key files**

- Modify: `src/shared/settings/schema.ts` — add `ollama.baseUrl`, `ollama.model`, `ollama.models` (object), update `SettingsGroup` type to include `'ai'`
- Modify: `src/renderer/src/views/Settings.vue` — add "AI / Local Models" section content (replacing placeholder for agents/AI section)
- Create: `src/renderer/src/composables/useOllama.ts` — renderer-side composable; reads `useSettingsStore` for config, calls `window.api.ollama.*`

**Approach**

`SettingsSchema` additions:

```ts
'ollama.baseUrl': string       // default: 'http://localhost:11434'
'ollama.model': string         // default: 'llama3.2' (or 'mistral')
'ollama.models': Record<string, string>  // per-feature: { insights?, tabNaming?, commitDraft? }
```

`useOllama` composable:

```ts
function useOllama() {
  const settingsStore = useSettingsStore()
  function modelFor(feature: 'insights' | 'tabNaming' | 'commitDraft'): string {
    const overrides = settingsStore.get('ollama.models')
    return overrides[feature] ?? settingsStore.get('ollama.model')
  }
  async function generate(prompt: string, feature: ...): Promise<string> { ... }
  return { generate, modelFor }
}
```

Settings UI: Add a new nav section "AI / Local Models" (id: `'ai'`) to Settings.vue. Show base URL input, default model input, and three optional per-feature override inputs.

**Risks**

- `ollama.models` is an object type — it needs a new `SettingValueType` entry or use the existing `'record'` type. Check schema: `'record'` type exists in `SettingValueType`. Need to confirm `SettingsGroup` can be extended to `'ai'`.
- The Settings view's nav item list (hard-coded in Settings.vue `sections` array) needs a new entry.

---

#### CMMT-01: "Draft with Ollama" Button

**Current state**

`VersionControl.vue` has a `UTextarea` for commit message with `v-model="commitMessage"`. No `#trailing` slot is used currently. The staged files list is in `stagedFiles` ref. No `git:stagedDiff` IPC handler exists — only `git:fileStatus` (which files are staged) and `git:diffNames`. A new IPC handler for getting the staged diff text (`git diff --cached`) is needed.

**Key files**

- Modify: `src/renderer/src/views/VersionControl.vue` — wrap `UTextarea` in form that uses `#trailing` slot; add "Draft" button; add `draftCommitMessage()` function
- Modify: `src/main/ipc/gitHandlers.ts` — add `git:stagedDiff` handler (`git.diff(['--cached'])`)
- Modify: `src/preload/index.ts` + `src/preload/index.d.ts` — add `gitStagedDiff(): Promise<string>`
- Depends on: OLLA-01/02 (useOllama composable)

**Approach**

The `UTextarea` `#trailing` slot is top-aligned per spec. Button shows a spinner while loading (`draftLoading` ref). Button is disabled when `stagedFiles.length === 0` or `draftLoading`. On click: call `window.api.gitStagedDiff()` to get the diff text, send to Ollama via `useOllama().generate(prompt, 'commitDraft')`, replace `commitMessage.value` with result. Prompt instructs Ollama to output a conventional commit message (type, scope, description) only, no explanation.

Error handling: if Ollama not ready → toast "Could not reach Ollama. Check Settings > AI." Button returns to enabled state.

**Risks**

- `UTextarea` `#trailing` slot behavior must be confirmed via `mcp__nuxt-ui-remote`. The spec notes it is top-aligned (not vertically centered like `UInput`).
- Staged diffs can be large. Should truncate at ~8000 chars before sending to Ollama to avoid context length errors.

---

## Key Files

### New files to create

- `src/renderer/src/components/CommandPalette.vue`
- `src/renderer/src/components/InsightsPopover.vue`
- `src/renderer/src/components/TerminalPaneGroup.vue`
- `src/renderer/src/stores/insights.ts`
- `src/renderer/src/composables/useOllama.ts`
- `src/main/services/OllamaService.ts`
- `src/main/ipc/ollamaHandlers.ts`

### Files to modify

- `src/shared/settings/schema.ts` — add `terminal.padding`, `ollama.*` keys, `'ai'` group
- `src/shared/shortcuts.ts` — no changes needed (already has `commandPalette.*`)
- `src/renderer/src/App.vue` — register CommandPalette, add Ctrl+P / Ctrl+Shift+P bindings, swap TerminalPanel → TerminalPaneGroup
- `src/renderer/src/components/TerminalPanel.vue` — refactor to single-pane component (accepts `paneId`)
- `src/renderer/src/components/TerminalTab.vue` — add padding option, fit-on-show trigger, heuristic title logic
- `src/renderer/src/components/FileExplorer.vue` — wire InsightsPopover, provide insights state to tree
- `src/renderer/src/components/FileTreeNode.vue` — consume insights `showOnly`/`highlight`
- `src/renderer/src/stores/terminal.ts` — pane-aware refactor
- `src/renderer/src/types/terminal.ts` — add `TerminalPane` type, `manualTitle` to `TerminalTab`
- `src/renderer/src/views/VersionControl.vue` — add Draft button to commit textarea
- `src/renderer/src/views/Settings.vue` — add AI section, terminal padding field
- `src/renderer/src/composables/useKickoff.ts` — update `openTab` calls to be pane-aware
- `src/renderer/src/reviewBridgeHandler.ts` — update tab lookups across panes
- `src/main/index.ts` — register OllamaHandlers, add `fs:listAllFiles` IPC for command palette
- `src/main/ipc/gitHandlers.ts` — add `git:stagedDiff` handler
- `src/preload/index.ts` — add Ollama API, `gitStagedDiff`, `fsListAllFiles`
- `src/preload/index.d.ts` — type declarations for above

---

## Implementation Order

1. **OLLA-01: OllamaService** — Main process service, IPC handlers, preload bridge. No UI deps. Unblocks all other Ollama callers.

2. **OLLA-02: Settings keys + useOllama composable** — Add schema keys first (required before any renderer code can compile against them). Create composable. Add AI settings section in Settings.vue.

3. **TERM-01: Padding + fit-on-show** — Simple, isolated change. Does not depend on pane refactor. Adds `terminal.padding` to schema (do alongside OLLA-02 schema changes in a single schema commit).

4. **TERM-02 + TERM-03: Pane store refactor + TerminalPaneGroup** — Highest complexity. Do as a single unit since the store refactor and UI refactor are coupled. Audit all store consumers before starting.

5. **TERM-04: Tab naming** — Depends on OLLA-01/02 and benefits from the post-TERM-03 TerminalPanel structure. Add heuristic + Ollama fallback + double-click rename.

6. **CMND-02: Command Palette** — Independent of Ollama. Can be done in parallel with TERM work. Requires `fs:listAllFiles` IPC addition.

7. **INSG-01: Insights store + InsightsPopover** — Creates the store and UI scaffold without the Ollama call wired. Popover opens, saved views list renders, file tree filtering works with stubbed data.

8. **INSG-02: Ollama Insights call** — Wire `useOllama` into InsightsPopover. Depends on OLLA-01/02 and INSG-01.

9. **CMMT-01: Commit draft** — Depends on OLLA-01/02. Requires `git:stagedDiff` IPC.

Note: CMND-02 and OLLA-01/02+TERM-01 can proceed in parallel if multiple agents are working simultaneously. TERM-02/03 should be a dedicated focused unit due to breadth of consumer changes.

---

## Risks & Complexity

| Area                              | Risk                                                      | Mitigation                                                                                                                           |
| --------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| TERM-02/03 store refactor         | Highest complexity — 6+ consumer files, live PTY state    | Audit all `terminalStore.*` references before starting; run full build after each consumer update                                    |
| Ollama auto-start on Windows      | `ollama.exe` path resolution; ENOENT vs ECONNREFUSED      | Distinguish error types explicitly; `ENOENT` = not installed (toast with install link), `ECONNREFUSED` = not running (attempt spawn) |
| File listing for command palette  | No recursive listing IPC exists                           | Add `fs:listAllFiles(root): Promise<string[]>` IPC in main — walks directory excluding node_modules/.git; returns relative paths     |
| `UTextarea` `#trailing` slot      | API not confirmed                                         | Verify via `mcp__nuxt-ui-remote` before implementing CMMT-01                                                                         |
| `UCommandPalette` `groups` prop   | Must match exact Nuxt UI v4 shape                         | Verify via `mcp__nuxt-ui-remote` before implementing CMND-02                                                                         |
| INSG-02 large file trees          | Sending 1000+ file paths to Ollama may hit context limits | Cap at 500 paths; summarize directories when over threshold                                                                          |
| ANSI escape stripping for TERM-04 | Raw PTY output contains ANSI codes                        | Lightweight regex strip before heuristic matching and Ollama sends                                                                   |
| Pane drag handle                  | CSS flex width split without a library                    | Follow existing `startTerminalResize` pattern in App.vue; store widths as percentages                                                |

---

## Validation Architecture

### CMND-02: Command Palette

- Grep: `CommandPalette.vue` exists; `ctrl_p` and `ctrl_shift_p` appear in `App.vue`'s `defineShortcuts`
- UI test: Press Ctrl+P → modal opens in file search mode; type a filename → results appear. Press Ctrl+Shift+P → command results. Type `>` in file mode → switches to command mode. Select a `.vue` file → opens in CODE view. Select a `.md` → opens in SPEC view.
- Build: `npm run build` (no type errors)

### TERM-01: Terminal Padding + Fit-on-Show

- Grep: `terminal.padding` in `schema.ts` and `TerminalTab.vue`
- UI test: Open Settings > Terminal > padding = 8. Open terminal → padding visible. Toggle panel closed and open → terminal fills height without manual resize. Switch tabs → active tab fills height.
- Settings validation: `settingsStore.get('terminal.padding')` returns number in renderer

### TERM-02/03: Terminal Splits

- Grep: `TerminalPane` in `types/terminal.ts`; `TerminalPaneGroup.vue` exists; `TerminalPanel.vue` accepts `paneId` prop
- UI test: Click split button → second pane appears side-by-side. Each pane has independent tab list. Close last tab in pane → pane closes. Drag handle between panes → widths adjust. Maximum 3 panes enforced.
- Store test: `terminalStore.panes.length` increments on split

### TERM-04: Tab Naming

- Grep: `appendOutput` calls heuristic function; Ollama fallback after 15s debounce; `manualTitle` on `TerminalTab` type
- UI test: Open terminal, run `npm run dev` → tab title updates to reflect the command. Double-click tab → inline edit activates. After 15s idle with no heuristic match → Ollama-generated label appears.

### INSG-01/INSG-02: Insights Mode

- Grep: `src/renderer/src/stores/insights.ts` exists; `InsightsPopover.vue` exists; `showOnly`/`highlight` consumed in `FileTreeNode.vue`
- UI test: Click sparkles button → InsightsPopover opens. Type "auth files" → Ollama call fires. File tree filters to matching files. Highlighted files show primary color accent. Click save → view named and persisted. Click saved view → reapplies filter. Click clear → full tree restored.
- IPC test: `storeGet('insights.savedViews')` returns saved views after restart

### OLLA-01/02: Ollama Infrastructure

- Grep: `OllamaService.ts` in `src/main/services/`; `ollamaHandlers.ts` in `src/main/ipc/`; `ollama.*` keys in `schema.ts`; `useOllama.ts` in composables; `window.api.ollama.*` in `preload/index.ts`
- Unit test: `ollama:listModels` IPC returns model list when Ollama is running
- Auto-start test: Kill Ollama process; trigger a generate call → observe `ollama serve` spawned; call succeeds after polling resolves
- Settings test: Change `ollama.model` in Settings > AI → `useOllama().modelFor('commitDraft')` returns updated value

### CMMT-01: Commit Draft

- Grep: `gitStagedDiff` in preload; `git:stagedDiff` in gitHandlers; `#trailing` slot used in VersionControl.vue
- UI test: Stage a file → "Draft" button becomes enabled. Click → spinner shows → commit message textarea populated with conventional commit format. With no staged files → button is disabled.
- IPC test: `window.api.gitStagedDiff()` returns non-empty string when files are staged

---

## RESEARCH COMPLETE
