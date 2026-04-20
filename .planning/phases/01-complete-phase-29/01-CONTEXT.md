# Phase 1: Complete Phase 2.9 - Context

**Gathered:** 2026-03-19
**Status:** Ready for planning

<domain>
## Phase Boundary

Ship all remaining Phase 2.9 workstreams: command palette (CMND-02), terminal padding and fit-on-show fix (TERM-01), terminal store pane-aware refactor (TERM-02), terminal split panel UI (TERM-03), Insights store and popover (INSG-01), Insights Ollama call (INSG-02), OllamaService in main process (OLLA-01), Ollama settings and composable (OLLA-02), terminal tab naming heuristic (TERM-04), and commit draft button (CMMT-01).

New capabilities beyond Phase 2.9 scope belong in Phase 3.

</domain>

<decisions>
## Implementation Decisions

### Command Palette UX (CMND-02)

- **Implementation**: `UModal` wrapping `UCommandPalette` (Nuxt UI built-in with Fuse.js fuzzy search). Use the `modal-command-palette-example` pattern.
- **File search scope (Ctrl+P)**: Project files only — search all files in the open project directory, matching filename and relative path.
- **Command search scope (Ctrl+Shift+P)**: The existing `useCommandRegistry` `commands` ref (all registered commands with resolved shortcuts).
- **Mode switching**: Watch `v-model:search-term`. If the search term starts with `>`, switch to command mode (pass command `groups`); otherwise use file search `groups`. Stripping the `>` prefix from the actual search query sent to Fuse.
- **Result display**: Ungrouped flat list — all results in a single scrollable list. No category groupings.
- **File result selection**: Route by file type — code files (`.ts`, `.js`, `.vue`, `.py`, etc.) open in the CODE view / Monaco editor; spec/markdown files (`.md`, `.spec`) open in the Spec view. Claude's discretion on the routing logic.
- **Registration**: `CommandPalette.vue` modal registered in `App.vue`, keybindings wired via `useShortcuts`.

### Terminal Splits (TERM-02, TERM-03)

- **Store refactor (TERM-02)**: Replace `tabs: TerminalTab[]` with a pane-aware model: `panes: TerminalPane[]` where each `TerminalPane` has its own `tabs: TerminalTab[]` and `activeTabId`. Maximum 3 panes.
- **Split action**: Clicking `+` opens a new empty terminal in the same shell type as the active pane's active tab. Same CWD as the current project.
- **Layout**: Horizontal flex layout (`TerminalPaneGroup.vue`). Panes start at equal widths and are user-resizable via drag handles between panes.
- **Pane independence**: Each pane has its own independent tab list with its own tab bar. Existing `TerminalPanel.vue` becomes a single pane's tab UI, composed within `TerminalPaneGroup`.
- **Pane close**: When the last tab in a pane is closed, the pane auto-closes. Remaining panes resize to fill the space.
- **Pane controls**: `+` (split) button in the terminal panel header adds a new pane. Each pane has a `×` close control in its own tab bar (or pane header).

### Terminal Padding and Fit-on-Show (TERM-01)

- **New setting key**: `terminal.padding` (number, pixels) — added to `src/shared/settings/schema.ts`.
- **Behavior**: xterm padding value applied from `useSettingsStore`. The fit-on-show fix ensures `fitAddon.fit()` is called whenever the terminal panel is shown or a tab is switched to, so terminals fill the full panel height without manual resize.
- **Claude's Discretion**: Default padding value, settings UI placement within the Terminal settings section.

### Insights Mode (INSG-01, INSG-02)

- **Query input**: User types a natural language query in `InsightsPopover.vue` (e.g., "show me all auth-related files"). No predefined view types — fully free-form.
- **Ollama call (INSG-02)**: OllamaService sends the query + file tree listing, returns `{ name: string, showOnly: string[], highlight: string[] }`. Structured output / JSON mode.
- **File tree response**:
  - `showOnly`: Files NOT in the list are hidden from the tree entirely.
  - `highlight`: Files in this list get a color accent (primary color indicator) in the tree.
- **Saved views**: After a query runs, user can optionally name and save the view. Saved views persisted via `electron-store` (`store:get/set` IPC). Saved views appear in `InsightsPopover` as a clickable list — clicking reactivates the view (re-applies `showOnly`/`highlight` without re-querying Ollama).
- **Exit**: A clear/deactivate action in the popover restores the full file tree.
- **Insights store (INSG-01)**: Pinia store with `InsightView` type (`{ name, showOnly, highlight }`), `activeView`, and `savedViews`. Persisted via `store:get/set`.

### Ollama Integration (OLLA-01, OLLA-02)

- **OllamaService (OLLA-01)**: Main process service at `src/main/services/OllamaService.ts`. Exposes `generate`, `chat`, `listModels`, streaming. IPC channels registered in the relevant handlers file. Preload bridge entries added.
- **Settings keys (OLLA-02)**: Three new keys in `src/shared/settings/schema.ts`:
  - `ollama.baseUrl` (string, default: `http://localhost:11434`)
  - `ollama.model` (string, default model name TBD by Claude)
  - `ollama.models` (object) — per-feature model overrides: `{ insights?: string, tabNaming?: string, commitDraft?: string }`
- **Settings UI**: New "AI / Local Models" section in the Settings view. Shows base URL, default model, and per-feature overrides.
- **`useOllama` composable**: Renderer-side composable that reads `useSettingsStore` for Ollama config and calls `window.api.ollama.*` IPC.

### Ollama Error Handling (cross-cutting: INSG-02, TERM-04, CMMT-01)

- **Ollama not running**: `OllamaService` detects connection failure and attempts to auto-start by spawning `ollama serve` as a background process (hidden, not in terminal panel).
- **During startup**: The triggering UI shows a loading/pending state. OllamaService polls until Ollama is ready (up to ~5s), then retries the original request. If startup times out, falls back to error state.
- **Model not installed**: Toast error: "Model '{model}' not found. Update the model in Settings > AI." with a link or button to navigate to the AI settings section.
- **Feature degradation when Ollama unavailable after timeout**:
  - Tab naming (TERM-04): Falls back to shell name (PowerShell / Bash).
  - Insights (INSG-02): Shows inline error in the popover.
  - Commit draft (CMMT-01): Button shows disabled/error state.

### Terminal Tab Naming (TERM-04)

- **Heuristic phase**: Parse PTY output to detect running process + directory. Tab title updates to process name or command (e.g., "npm run dev", "git", "python"). If a clear process is detected, apply immediately.
- **Ollama fallback (after 15s with no clear heuristic match)**: Send a sample of the terminal output to Ollama. Ollama returns a 2–4 word label (e.g., "Running tests", "Building frontend"). Tab title updated with this label.
- **Double-click rename**: User can double-click a tab to inline-edit the title. Manual names persist for the session.

### Commit Draft (CMMT-01)

- **Button placement**: Inline within the commit message `UTextarea` using the `#trailing` slot. Button appears top-aligned in the trailing area of the textarea (per Nuxt UI UTextarea `#trailing` slot behavior).
- **Trigger**: Button enabled only when there are staged files. Shows loading spinner while Ollama is drafting.
- **Result**: Generated conventional commit message replaces the textarea content entirely.
- **Prompt**: Send the staged diff to Ollama, instruct it to produce a conventional commit message (type, scope, description). Claude's discretion on exact prompt.

### Claude's Discretion

- Terminal padding default value and step size
- xterm `fitAddon.fit()` exact trigger points (visibility observer vs. panel toggle events)
- File type routing logic for command palette (full extension list)
- Ollama prompt templates for all three features (Insights, tab naming, commit draft)
- Default Ollama model name
- Exact drag handle implementation for pane resizing
- IPC channel naming for Ollama

</decisions>

<canonical_refs>

## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Settings

- `src/shared/settings/schema.ts` — Source of truth for all settings keys. New keys (`terminal.padding`, `ollama.*`) must be added here first, including type, default, and metadata.

### Command Palette

- `src/renderer/src/composables/useCommandRegistry.ts` — Existing registry: `commands` ref, `registerAction`, `refreshShortcuts`. CommandPalette.vue consumes this.
- `src/shared/commands.ts` — `COMMAND_SEED` (built from menu schema) and `Command` / `CommandSeed` types.
- `src/renderer/src/App.vue` — CommandPalette.vue must be registered here; keybindings for Ctrl+P / Ctrl+Shift+P wired here.

### Terminal

- `src/renderer/src/stores/terminal.ts` — Current flat tab model. TERM-02 refactors this to a pane-aware model.
- `src/renderer/src/types/terminal.ts` — `TerminalTab`, `TerminalShell`, `TerminalTabStatus` types. Pane type (`TerminalPane`) added here.
- `src/renderer/src/components/TerminalPanel.vue` — Current single-group tab UI. Becomes a per-pane component inside `TerminalPaneGroup.vue`.

### Ollama / Main Process

- `src/main/ipc/storeHandlers.ts` — Pattern for IPC handler registration; follow for Ollama IPC channels.
- `src/preload/index.ts` + `src/preload/index.d.ts` — Preload bridge; Ollama IPC entries added here.

### Version Control

- `src/renderer/src/views/VersionControl.vue` — Commit textarea location. "Draft with Ollama" button added to the commit message UTextarea `#trailing` slot.

### Insights / File Explorer

- `src/renderer/src/components/FileExplorer.vue` — Insights stub location (`onInsightsClick`). `InsightsPopover.vue` wired here.
- `src/renderer/src/main/store/index.ts` (electron-store) — Pattern for persisted store; Insights saved views use `store:get/set` IPC.

### CLAUDE.md Constraints

- `CLAUDE.md` (project root) — Key constraints: settings consumers use `useSettingsStore`; all new settings keys added to `src/shared/settings/schema.ts` first; theme sync via `useThemeSync`; Nuxt UI component APIs verified via `mcp__nuxt-ui-remote` before implementing.

</canonical_refs>

<code_context>

## Existing Code Insights

### Reusable Assets

- `useCommandRegistry.ts`: Fully implemented. `commands` ref ready for `UCommandPalette`'s `groups` prop. `registerAction` wires live handlers from App.vue.
- `useShortcuts.ts`: Resolves shortcut strings. Command palette keybindings (Ctrl+P, Ctrl+Shift+P) registered here.
- `useSettingsStore` (Pinia): Source for all settings reads in renderer. Ollama config, terminal padding all read from here.
- `TerminalTab.vue`: Renders xterm for a single tab. Reused as-is inside each pane; no changes expected.
- `TerminalPanel.vue`: Currently the full terminal UI. Refactored to become a single-pane unit inside `TerminalPaneGroup.vue`.
- `electron-store` via `store:get/set` IPC: Pattern established in `storeHandlers.ts`. Insights saved views use this same pattern.

### Established Patterns

- **IPC**: Main process services in `src/main/services/`. IPC handlers in `src/main/ipc/`. Preload bridge in `src/preload/index.ts` + `index.d.ts`. OllamaService follows this exact pattern.
- **Pinia stores**: Options API style (`defineStore('name', { state, getters, actions })`). New stores (Insights) follow this.
- **Settings**: New keys added to `src/shared/settings/schema.ts` (type + default + metadata). `useSettingsStore.get(key)` in renderer.
- **Nuxt UI**: Components verified via `mcp__nuxt-ui-remote` before implementing. `UCommandPalette` inside `UModal`, `UTextarea` with `#trailing` slot are confirmed available.

### Integration Points

- `App.vue`: Global keyboard shortcut handler, modal registration. CommandPalette.vue and its open/close state live here.
- `TerminalPanel.vue` → `TerminalPaneGroup.vue`: TerminalPanel becomes a pane component; TerminalPaneGroup orchestrates 1–3 panes in a horizontal flex layout with drag handles.
- `FileExplorer.vue` `onInsightsClick`: Replace placeholder toast with `InsightsPopover.vue` open trigger.
- `VersionControl.vue` commit textarea: Wrap existing textarea in `UTextarea` with `#trailing` slot containing the "Draft with Ollama" button.

</code_context>

<specifics>
## Specific Ideas

- Command palette uses Nuxt UI's `UCommandPalette` inside `UModal` — there is an official `modal-command-palette-example` in Nuxt UI docs to reference.
- `UTextarea` `#trailing` slot is top-aligned (not vertically centered like `UInput`) — position the "Draft" button accordingly.
- Ollama auto-start: spawn `ollama serve` as a background process (not in the terminal panel); poll with a short interval until the API responds; retry the original request. Timeout at ~5s.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within Phase 2.9 scope.

</deferred>

---

_Phase: 01-complete-phase-29_
_Context gathered: 2026-03-19_
