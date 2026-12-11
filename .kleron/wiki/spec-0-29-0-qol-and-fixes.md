---
title: 'Spec: 0.29.0 Bug Fixes, Tweaks & QoL'
created: '2026-12-11T00:35:00.000Z'
updated: '2026-12-11T02:11:00.000Z'
---
# Spec: 0.29.0 Bug Fixes, Tweaks & QoL

**Status:** Draft — Design Locked, 2026-12-10.  
**Source:** [[0-29-0-bug-fixes-tweaks-and-qol]].  
**Related:** [[spec-familiar-conversational-feed]], [[spec-kanban-ux-overhaul]], [[spec-settings-collections]], [[spec-experience-modes]].

---

## 1. Scope

Everything from the top half of [[0-29-0-bug-fixes-tweaks-and-qol]]:
- **8 targeted bug fixes & small UI tweaks** (with verified root causes below).
- **3 QoL mini-specs** that require explicit contracts before implementation:
  1. **Modern Chat Busy Indicator**
  2. **Platform & Compact-Keyboard Shortcut Pass**
  3. **Phased Error Reporting & Agent Diagnosis**

---

## 2. Locked Design Decisions

| # | Area | Decision |
|---|---|---|
| **Q1** | **Busy indicator** | Axe the broken `"Edited N files…"` progress branch and all whimsical random phrases (`PHRASES`). Replace with a deterministic contextual live status line sharing the live-activity engine with Familiar + an elapsed timer (`0:12`) and subtle shimmer. |
| **Q2** | **Shortcuts — platform defaults** | Extend `SHORTCUT_DEFAULTS` with optional per-platform bindings (`default`, `mac?`). Eliminate sole reliance on `F1–F12`, `PageUp`/`PageDown`, `Home`/`End`, `Insert`, `Numpad`, and macOS Option-letter dead keys (`e.code` fallback + Mac-safe chords). |
| **Q3** | **Shortcuts — audit & UI** | Wire or remove unwired shortcut actions (`git.*`, `kanban.*`, `widgets.*`, `artifacts.*`), resolve default collisions (`ctrl_alt_d`, `ctrl_alt_p`), fix macOS `meta` recording in `KeyboardShortcutsSettings.vue`, and add conflict highlighting + **Reset to platform defaults** in `Settings → Keyboard Shortcuts`. |
| **Q4** | **Error Reporting (P1)** | Attach a **Report** action to unexpected `notifyError` toasts (and a **Report a Bug…** entry in Help menu & Command Palette). Clicking it opens a quick **Preview & Redact Modal** (scrubbed `diagnostics.jsonl` tail, version, OS, error stack, optional user note) → launches a pre-seeded Bug Report agent chat that drafts the GitHub issue and files it via `gh issue create` (or pre-filled GitHub browser URL fallback when `gh` is unavailable/unauthed). |
| **Q5** | **Agent Diagnosis (P2)** | Two-stage opt-in from the Bug Report chat: (1) **Diagnose first** — agent inspects logs + source to pinpoint root cause and enrich the GitHub issue; (2) **Explicit Fork & Draft PR** — user opts in to fork/clone Kleron into a dedicated diagnosis workspace (or reuse a configured local Kleron checkout), verify a fix against checks, and open a **Draft PR** linked (`Fixes #N`) only after explicit approval. |
| **Q6** | **Dead settings cleanup** | Delete `kanban.triageAutoOpen`, `familiar.catalogRefresh.enabled`, `familiar.linkPreviews.enabled`, and `familiar.events.dailyCap` from schema, defaults, metadata, and Settings UI (with a clean schema test verifying no unreferenced non-reserved keys remain). |

---

## 3. Targeted Bug Fixes & Small Tweaks (Verified Root Causes)

### 3.1 Wiki Save Bug (Untitled + Missing from Recents)
- **Files:** `src/renderer/src/components/panels/wiki/WikiEditView.vue`, `src/renderer/src/stores/wiki.ts`.
- **Root causes:**
  1. `projectRoot()` (`WikiEditView.vue:96–105`) scans open wiki tabs for `'/.kleron/'` instead of reading `useAppStore().currentProject?.path` (compare `WikiEmptyState.vue:103`). When only the new doc tab (`currentPath === ''`) is open, `projectRoot()` returns `null`, skipping `wikiStore.assignPath(props.tab.id, appPath, doc.title)` and leaving the tab stuck on `Untitled`.
  2. `wikiStore.assignPath()` (`stores/wiki.ts:273–280`) updates `tab.history` and `tab.title` on first save but never calls `recordVisit(path)`, so newly created docs never enter `recents`.
- **Fix:** Resolve the vault root from `useAppStore().currentProject?.path` (with existing tab scan only as fallback), call `recordVisit(path)` inside `assignPath`, and verify `<WikiEditView>` key transition (`edit:${currentPath}`) preserves focus/caret or cleanly transitions without losing unsaved edits.

### 3.2 Inner Panel Tabs Shifting on Click
- **Files:** `src/renderer/src/components/layout/PanelHost.vue`, `src/renderer/src/components/layout/PanelTab.vue`, `src/renderer/src/components/panels/EditorPanel.vue`, `src/renderer/src/components/panels/_shared/panelTabs.ts`.
- **Root causes:**
  1. In `PanelHost.vue:900–962`, `.dv-tab` defaults to `padding-inline: 14px`, while `.dv-tab.dv-active-tab:has(.panel-tab-close)` widens to `padding-inline-end: 30px` and `.dv-tab:has(+ .dv-tab.dv-active-tab)` widens to `padding-inline-end: 22px` with a padding transition (`L808`), visibly shifting neighboring tabs on click.
  2. In `EditorPanel.vue:171, 198–200`, preview tabs apply `italic`, which alters glyph width when clicking pins the tab and removes `italic`.
  3. Audit `panelTabs.ts` consumers (`EditorPanel`, `DocTabBar`, `TerminalPanel`, `InsightsPanel`, `FileExplorer`, `KanbanToolbar`) to guarantee constant horizontal footprint between active and inactive states (reserve close-button slot width rather than expanding padding on active; avoid active/inactive font-weight or italic metric shifts).

### 3.3 Panel Tabs Overflow Dropdown (Transparent / Unstyled)
- **Files:** `src/renderer/src/components/layout/PanelHost.vue` + new Nuxt UI overflow trigger/menu component (`src/renderer/src/components/layout/PanelTabsOverflow.vue`, or themed container + `UDropdownMenu`).
- **Root cause:** `PanelHost.vue:748–762` sets `--dv-group-view-background-color`, `--dv-activegroup-hiddenpanel-tab-background-color`, and `--dv-tab-divider-color` to `transparent` so main-grid groups reveal `--kleron-surface-canvas`. Dockview's default `.dv-tabs-overflow-container` inherits those transparent vars (`dockview.css:3059–3085`), rendering an invisible, borderless list.
- **Fix:** Replace or style Dockview's tab-overflow dropdown using `@nuxt/ui` (`UDropdownMenu` or Nuxt UI surface tokens `bg-elevated border border-default shadow-lg rounded-md`) with crisp active-tab indicator, panel icon, close action, and keyboard navigation.

### 3.4 Dead Settings Audit (`kanban.triageAutoOpen` + 3 Familiar Keys)
- **Files:** `src/shared/settings/types.ts`, `src/shared/settings/defaults.ts`, `src/shared/settings/metadata.ts`, `src/renderer/src/components/settings/SettingsKanban.vue`, `src/shared/settings/__tests__/`.
- **Removals:**
  - `kanban.triageAutoOpen` (`types.ts:565`, `defaults.ts:264`, `metadata.ts:1710`, `SettingsKanban.vue:50–58, 599`)
  - `familiar.catalogRefresh.enabled` (`types.ts:874`, `defaults.ts:422`, `metadata.ts:3020`)
  - `familiar.linkPreviews.enabled` (`types.ts:875`, `defaults.ts:423`, `metadata.ts:3032`)
  - `familiar.events.dailyCap` (`types.ts:877`, `defaults.ts:424`, `metadata.ts:3043`)
- **Guard:** Add a lightweight vitest check (or audit script) flagging any `SettingsKey` with zero runtime references outside `src/shared/settings/` and `Settings*.vue` (with an explicit allowlist for dynamic template-literal keys like `wellbeing.${kind}.*`).

### 3.5 Settings → Kanban → Card Properties Visual Overhaul
- **Files:** `src/renderer/src/components/settings/SettingsKanban.vue:148–185`, `src/shared/kanban.ts:64–120`.
- **Issue:** Currently renders 11 cramped 2-column bordered `div` boxes where labels and descriptions clip via `truncate`, clashing with the rest of Settings (WS45 row-based `SettingsSection` / `InventoryList` aesthetics).
- **Fix:** Rebuild Card Properties using clean single-column stacked rows (or grouped sections: *Identity*, *Workflow*, *Live Signals*) following WS45's row grammar — icon + untruncated label + subtle muted description + trailing `<USwitch>` — topped by a compact preset bar (`Minimal` / `Default` / `All`) with active-preset visual feedback and an inline mini card preview (or live count badge like `6 of 11 shown`).

### 3.6 Preview Panel URL Stuck on Back / Forward Navigation
- **Files:** `src/main/preview/PreviewViewHost.ts`, `src/main/ipc/previewSessionIpc.ts`, `src/renderer/src/stores/previewSessions.ts`, `src/renderer/src/components/panels/PreviewPanel.vue`.
- **Root cause:** `PreviewViewHost.trackZoomAndNavigation()` (`L396–420`) only listens to `'did-navigate'`, so SPA / History-API back-forward (`'did-navigate-in-page'`) never reports a URL change. The `'session:navigated'` event itself is **not** dropped: `previewInspectorIpc.ts:194–199` forwards it on `preview:session:navigated`, and `usePreview.ts:254` feeds it to `store.handleNavigation(url)`. (`previewSessionIpc.ts:106–122` forwarding only `changed`/`url-detected`/`crashed`/`failed` is a separate channel and is fine.) There is also no `canGoBack` / `canGoForward` state anywhere, so the nav arrows can't reflect history. Back/forward live in the renderer (`PreviewPanel.vue:741–747`) as `Runtime.evaluate('history.back()')`, which does nothing on error pages or pages without a JS context.
- **Fix:**
  - Add a `'did-navigate-in-page'` listener (main frame only) that emits the **existing** `'session:navigated'` event. Do not add a second navigation path via `'changed'`.
  - Extend the `session:navigated` payload with `canGoBack` / `canGoForward` from `webContents.navigationHistory`, and have `handleNavigation` drive the nav-arrow disabled states.
  - Replace the `Runtime.evaluate('history.back()')` / `forward()` calls with a `preview:go-back` / `preview:go-forward` IPC that calls `webContents.navigationHistory.goBack()` / `goForward()`.
  - Update `record.session.url` inside `PreviewViewHost`'s navigation handler alongside emitting `session:navigated` so main-process session state and renderer `handleNavigation` never drift.

### 3.7 Fresh App Version Flips Saved Chat / Editor Mode
- **Files:** `src/renderer/src/stores/layout.ts:1215–1239, 2654, 2762–2774`, `src/renderer/src/stores/layoutStorage.ts:23, 119–179`.
- **Root causes:**
  1. `hydrate()` (`layout.ts:1229–1234`) checks `hasLegacy = !hasChatV3 && readLegacyLayout(projectPath) != null` and forces `mode = 'chat'` whenever a project was only ever saved in Editor mode (no `chat` v3 snapshot) or when booting at Hub (`projectPath === null`) while a global `layout-state-v2`/`v1` key still exists.
  2. `hydrate()` then calls `writeStoredMode(workspaceMode.value)` (`L1234`) on **every** run, not only during the legacy migration, so any in-memory clamp becomes the saved mode.
  3. `L1233` clamps to `'chat'` whenever `editorModeAllowed` is false. `editorModeAllowed` is `get('layout.allowEditorMode') !== false` (`L1120–1122`), so it is **not** transiently false before settings load (undefined → allowed). It is false when the user is in a mode where `layout.allowEditorMode` is off (Lite by default), and cause 2 then permanently overwrites the saved Editor preference, so returning to Nimble/Advanced lands in Chat.
  4. `modeBySpace` is an in-memory `Map` (`L2654`) lost on restart; `workspaceMode` is persisted globally in `localStorage` (`layout-mode-v1`, `layoutStorage.ts:23, 119–125`).
- **Fix (locked):**
  - Only apply the `hasLegacy` migration when **no** v3 snapshot exists for *either* `'chat'` or `'editor'` AND no mode is stored; never trigger it when `projectPath === null` (Hub).
  - Stop writing the stored mode from `hydrate()`. Write it only on an explicit user mode change (`setWorkspaceMode`) and from the one-time legacy migration. When `editorModeAllowed` is false, clamp in memory for rendering and leave the saved mode alone.
  - **Per-space persistence (locked):** Persist `workspaceMode` **per space** (`layout-mode-v2:<spaceKey>`, falling back to global `layout-mode-v1`, then `layout.defaultMode`) so each space restores its own saved Chat/Editor mode across restarts, aligning disk persistence with the existing `modeBySpace` map.

### 3.8 Escape Closes Kanban Split
- **Files:** `src/renderer/src/components/panels/kanban/KanbanPanel.vue:769–774`, `KanbanBoard.vue:239–242`, `KanbanListView.vue:932–935`, `KanbanCardInspector.vue`.
- **Intent:** Escape closing the split (inspector `sidePanel`) is the wanted behaviour; the bug is that it fires at the wrong time.
- **Root causes:**
  1. `KanbanBoard.vue:239–241` and `KanbanListView.vue:932–934` clear the card selection on Escape and call `preventDefault()` but not `stopPropagation()`. The event bubbles to `KanbanPanel.vue:769–773`'s root `@keydown`, which doesn't check `defaultPrevented`, so one Escape both clears the selection **and** closes the split.
  2. `hasOpenOverlay()` (`KanbanPanel.vue:719–721`) is a document-wide `querySelector('[role="listbox"],[role="menu"],[role="dialog"]')`, so a menu or dialog open anywhere in the app (another panel) blocks Escape here.
- **Fix:** Make Escape layered:
  1. Open modal / popover / dropdown belonging to this panel → handled by the overlay (do not close the split). Scope `hasOpenOverlay()` to overlays opened from this panel rather than the whole document.
  2. Inline edit input (`KanbanCardInspector`, and the existing rename cancels in `KanbanCard.vue:615–618` / `KanbanListRow.vue:440–443`) → reverts the edit and blurs (`@keydown.escape.stop.prevent`).
  3. Multi-card selection on board/list → clears the selection and calls `e.stopPropagation()`; a **second** Escape closes the split.
  4. Otherwise (focus anywhere in the Kanban panel, including the split pane or toolbar) → closes `sidePanel`.

---

## 4. QoL Mini-Spec A: Modern Chat Busy Indicator

### 4.1 Goals
- Remove `PHRASES` and `buildProgressPhrase` (`Edited N files…`) from `src/renderer/src/components/chat/GeneratingIndicator.vue`.
- Lift & generalize `describeLiveToolActivity` from `src/shared/familiar/liveActivity.ts` into `src/shared/chat/liveActivity.ts` (re-exported by Familiar so zero duplication). Note it takes a single stream event (`LiveToolEventLike { type?, toolName?, toolInput?, message? }`, `:14–19, :102`); chat derives status from message-part state (the latest uncompleted `tool-use` part), so this needs a small part → `LiveToolEventLike` adapter rather than a straight reuse.
- `kleron_delegate` returns immediately, so `Waiting on N delegate(s)…` must come from the background-task store (`agent:task-updated`), not from open `tool-use` parts.
- `waiting-permission` overlaps `ChatWaitingBar.vue`; render one or the other, never both.
- Show grounded, real-time status at the bottom of an active chat turn.

### 4.2 Data Shape & Activity Derivation
```ts
// src/shared/chat/liveActivity.ts
export type BusyPhase =
  | 'connecting'
  | 'thinking'
  | 'tool'
  | 'delegating'
  | 'waiting-permission'
  | 'writing'

export interface LiveBusyStatus {
  phase: BusyPhase
  icon: string // Lucide icon, e.g. 'i-lucide-file-search', 'i-lucide-terminal', 'i-lucide-sparkles'
  label: string // e.g. 'Reading src/stores/chat.ts', 'Running npm run lint', 'Waiting on 2 delegates'
  detail?: string // optional short qualifier (e.g. active model or delegate count)
  startedAt: number // turn start epoch ms for elapsed timer
}
```
- **Deterministic mapping:**
  - Before first stream chunk: `Connecting…` / `Starting session…`
  - `thinking` part streaming: `Thinking…` (with brain/sparkles icon)
  - Active `tool-use` (latest uncompleted): specific verb + basename/arg (`Reading layout.ts`, `Editing WikiEditView.vue`, `Searching "useChatStore"`, `Running vitest`, `Checking Kanban board`, `Updating wiki…`, `Calling <mcpTool>`)
  - Active `kleron_delegate` / subagent running: `Waiting on N delegate(s)…` (with model/role hint when 1 delegate)
  - Pending permission / `ask_user`: `Waiting for your response…`
  - Text tokens streaming: `Writing reply…`
- **Visual design (`GeneratingIndicator.vue`):**
  - Compact horizontal status row using Nuxt UI tokens: subtle pulsing/spinning `UIcon` (`text-primary`), crisp single-line `text-sm text-muted` label with gentle CSS text shimmer (respecting `prefers-reduced-motion`), and a muted `tabular-nums` elapsed timer (`0:04`, `1:12`) ticking every 1s.
  - `role="status"` + `aria-live="polite"` announces phase transitions without spamming every second tick.

---

## 5. QoL Mini-Spec B: Platform & Compact-Keyboard Shortcut Pass

### 5.1 Data Shape (`src/shared/shortcuts.ts`)
```ts
export interface PlatformShortcutDefault {
  default: string // Linux / Windows (uses 'ctrl' as primary modifier)
  mac?: string // macOS override when 'ctrl' -> Cmd mapping collides with macOS or fails on Magic Keyboard
}
```
- `getDefaultShortcut(action: ShortcutAction, platform: Platform = currentPlatform()): string` resolves `mac ?? default` on `darwin`.
- Keep user overrides in `shortcuts.overrides` unchanged; only defaults become platform-aware.
- **Single binding per action (locked):** Keep one binding string per action per platform (`Record<ShortcutAction, PlatformShortcutDefault>`). Do not introduce `string | string[]` multi-alias arrays; keep `commandPalette.f1` as its own existing action separate from `commandPalette.toggle`, and pick one compact-safe default per platform for every action.

### 5.2 Key Rules & Fixes
1. **Fix macOS recording — every custom binding is currently dead on macOS (`KeyboardShortcutsSettings.vue:278–281` & `shortcutMatch.ts:43`):** the recorder pushes `'ctrl'` for `ctrlKey` and a literal `'meta'` for `metaKey` on every platform, but the matcher only checks `isPrimaryModifier(e) !== mods.has('ctrl')` (primary = Cmd on darwin) and never reads `'meta'`. So a recorded `Cmd+K` (`meta_k`) never matches, and a recorded `Ctrl+K` (`ctrl_k`) expects Cmd. Defaults only work because they don't go through the recorder. Fix: record the primary modifier (`isPrimaryModifier`) as `'ctrl'`; if physical Control on macOS is to be bindable, add a distinct token (e.g. `raw_ctrl`) to the binding grammar — which then has to be handled by the matcher, the recorder, keycap display, and every place a binding is rendered as a hint (`TopMenu.vue`, `commandMode.ts`).
2. **Unify key matching (`useAppShortcuts.ts:51` vs `shortcutMatch.ts:46–50`):** `shortcutMatch.ts` already falls back to `e.code` when Shift or Alt is held, which handles macOS Option dead keys (`π`/`≠`/`ø`). `useAppShortcuts.ts` has its own `e.key.toLowerCase()` path that doesn't. Route `useAppShortcuts` through the shared matcher instead of adding another fallback.
3. **Fix hardcoded `Ctrl` intercepts in main process:** `WindowManager.ts:336` and `PopoutWindowManager.ts:103` both catch `w` only with `input.control` (so `Cmd+W` isn't intercepted on macOS) — use `process.platform === 'darwin' ? input.meta : input.control`. `PreviewViewHost.ts:365–377` forwards `i`, `k`, `r`, `>`, Backspace and Escape with `input.control` only; give it the same platform check (its zoom branch at `:355` already uses `isPrimaryModifier`).
4. **macOS system-collision fixes:**
   - `terminal.toggle`: `ctrl_\`` on Win/Linux; `raw_ctrl_\`` (physical `Control+\``, matching VS Code on macOS — never `Cmd+\`` which switches OS windows).
   - `chat.permission.deny` vs `chat.speech.dictate`: resolve duplicate `ctrl_alt_d` (which also collides with macOS Dock toggle `Cmd+Opt+D`) → e.g. `chat.permission.deny = 'ctrl_shift_backspace'` (or context-scoped `Escape` / `Mod+Shift+D`), `chat.speech.dictate = 'ctrl_shift_m'`.
   - `commandPalette.terminalRun` vs `chat.queue.pushNext`: resolve duplicate `ctrl_alt_p` → e.g. `chat.queue.pushNext = 'ctrl_shift_enter'`.
   - Avoid `Cmd+Shift+N` / `Cmd+Shift+T` collisions where possible or verify intentional IDE parity.
5. **Compact / 86% / Magic Keyboard fixes (no sole reliance on `F1–F12`, `PgUp`/`PgDn`, `Home`/`End`, `Delete`):**
   - `panel.previousTab` / `panel.nextTab`: default to `ctrl_shift_[` / `ctrl_shift_]` (compact-safe everywhere and native `Cmd+Shift+[` / `Cmd+Shift+]` tab switching on macOS).
   - `panel.previousGroup` / `panel.nextGroup`: replace `alt_pageup`/`alt_pagedown` with `ctrl_alt_[` / `ctrl_alt_]` (or `Mod+Alt+Left`/`Right`).
   - `explorer.rename` & `kanban.renameCard`: keep `f2` on Win/Linux, default `Enter` (when focused in tree, macOS Finder convention) or `ctrl_shift_r` context-scoped on macOS.
   - `explorer.delete`: keep `delete` on Win/Linux, default `ctrl_backspace` (`Cmd+Backspace`, macOS Finder convention) on macOS.
   - `commandPalette.f1`: stays its own separate `f1` action alongside primary `commandPalette.toggle` (`ctrl_shift_p` / `Cmd+Shift+P`).
6. **Audit unwired actions:** 20 of the 33 `git.*` / `kanban.*` / `widgets.*` / `artifacts.*` actions have a palette command but no key dispatch, so binding them only changes the displayed hint: `git.pull/push/fetch/stash/stashPop/commit/createBranch/checkoutBranch/merge/rebase/discardAll` (11), `kanban.newCard/filter/toggleViewMode/toggleGroupByWorkstream/manageWorkstreams` (5; `kanban.filter`'s Ctrl+F is hard-coded at `KanbanPanel.vue:726–737`), `widgets.install/restartBackend` (2), `artifacts.openLatest/refine` (2). Wire them through a generic command-registry fallback when bound, and add a test asserting every `ShortcutAction` resolves to a dispatcher or a command id, so new unwired actions fail CI.
7. **Settings UI (`SettingsShortcuts.vue` / `KeyboardShortcutsSettings.vue`):**
   - Inline conflict badge (`UBadge color="warning"`) when two actions in the same scope share a binding, with a click-to-filter conflict link.
   - **Reset to platform defaults** button (with confirm dialog) alongside per-row reset.
   - Render platform-appropriate keycaps (`⌘`, `⌥`, `⌃`, `⇧` on macOS).

---

## 6. QoL Mini-Spec C: Phased Error Reporting & Agent Diagnosis

### 6.1 Phase 1 — Toast Report → Preview/Redact Modal → Bug Report Chat → GitHub Issue
- **Trigger surfaces:**
  1. `notifyError(options)` (`src/renderer/src/utils/notifyError.ts`): adds `reportable?: boolean` (defaults `true` when `options.error` is provided or explicitly opted in; `false` for expected validation/user-cancelled errors so we don't spam Report on typos). Appends a compact `Report` action button (`i-lucide-bug`) alongside any existing remedy action.
  2. **Help → Report a Bug…** (`src/shared/menuSchema.ts` + `TopMenu.vue`) and Command Palette command `Report a Bug` (`bugReport.open`).
- **Diagnostics Bundle & Scrubbing (`src/main/diagnostics/bugReportBundle.ts`):**
  ```ts
  export interface BugReportBundle {
    id: string
    capturedAt: string
    appVersion: string
    electronVersion: string
    platform: NodeJS.Platform
    arch: string
    experienceMode: string
    activePanel?: string
    error?: { title: string; description?: string; stack?: string }
    diagnosticsTail: string // last 150 lines of diagnostics.jsonl, scrubbed
    redactionCount: number // how many tokens/paths/secrets were masked
  }
  ```
  - **Mandatory scrubber:** replaces `os.homedir()`, workspace absolute paths (with `<workspace>`), Bearer/API keys (`sk-*`, `ghp_*`, `gho_*`, `AIza*`, `xox*`, JWTs, `Authorization:` headers), emails, and local IPv4 addresses before the preview modal ever displays the bundle.
  - **Precondition:** in packaged builds `diagnostics.mode: 'auto'` disables `DiagnosticsLog` entirely (`DiagnosticsLog.ts:60`), and `record()` returns at `:117` before the existing ring push (`ring`, 500 entries, `:66, :78`). So today Report would capture nothing on the builds testers run. Change `record()` to always push to the existing ring and gate only the file append on `enabled`; take the tail from `dump()`. Don't add a second buffer.
- **Preview & Redact Modal (`BugReportModal.vue`):**
  - Built with `UModal` + `UTextarea` (user "What were you doing?" note) + collapsible monospace editable diagnostics preview (shows `"N secrets/paths automatically redacted"`, user can delete/edit any line before sending).
  - Primary CTA: **Draft with Agent** → creates a dedicated Bug Report chat (with the scrubbed bundle attached as a read-only context card + structured prompt instructing the agent to summarize, check for obvious causes, show the proposed GitHub issue title/body/labels, and wait for approval before running `gh issue create --repo <kleron-repo>`).
  - Secondary CTA (no agent needed): **Open on GitHub** / **Copy Report** → opens pre-filled `https://github.com/<owner>/<repo>/issues/new?...` in the default browser (truncating long logs and copying full scrubbed bundle to clipboard with a toast hint).

### 6.2 Phase 2 — Agent Diagnosis & Explicit Opt-In Fork/Draft PR
- **Stage 1 — Read-Only Diagnosis (in the Bug Report chat):**
  - User clicks **Diagnose Root Cause** (or asks the agent in the Bug Report chat).
  - If the user has a local Kleron repo configured (`bugReport.localRepoPath` setting, or current space IS Kleron), the agent inspects it read-only; otherwise it uses `gh api` / `gh issue` / stack traces + logs to diagnose and append a technical diagnosis comment to the filed GitHub issue.
- **Stage 2 — Explicit Opt-In Fork & Draft PR:**
  - Triggered ONLY by explicit user action (**Fork & Attempt Fix** button / approval card — never automatic).
  - Main-process helper (`src/main/services/bugReport/DiagnosisWorkspaceService.ts`):
    - Checks `gh auth status` (actionable error toast if missing).
    - Reuses configured local Kleron repo (creating a clean git worktree `fix/issue-<N>`) OR runs `gh repo fork <kleron-repo> --clone` into `<userData>/diagnosis-workspaces/issue-<N>` (showing exact path & disk warning in the confirmation dialog).
    - Opens an isolated agent session in that worktree with the issue number + scrubbed diagnostics.
    - Agent implements fix + runs `npm run lint && npm run typecheck` + targeted tests.
    - Before pushing/opening PR: shows diff summary + approval prompt, then pushes branch to the user's fork and opens a **Draft PR** (`gh pr create --draft`) referencing `Fixes #<N>` with a disclosure footer (`Diagnosed and drafted via Kleron`).
- **Settings & Experience Mode Tier:**
  - `bugReport.repo` (default upstream Kleron repo slug, `tier: 'ungated'`), `bugReport.localRepoPath` (`string`, `tier: { min: 'advanced' }`), `bugReport.showToastAction` (`boolean`, default `true`, `tier: { min: 'lite' }`).

---

## 7. Proposed Workstream & Card Cut

Suggested Workstream: **WS56 — 0.29.0 Bug Fixes, Tweaks & QoL** (integration branch: `0-29-0/integration`, card branches `ws56/<slug>`).

| Order | Card | Scope | File Overlap Notes |
|---|---|---|---|
| 1 (parallel) | **WS56-1: Wiki save Untitled & recents fix** | `WikiEditView.vue`, `stores/wiki.ts` + tests | Isolated |
| 1 (parallel) | **WS56-2: Tab shift fix & Nuxt UI overflow dropdown** | `PanelHost.vue`, `PanelTab.vue`, `PanelTabsOverflow.vue`, `EditorPanel.vue`, `panelTabs.ts` | Isolated |
| 1 (parallel) | **WS56-3: Preview URL navigation sync** | `PreviewViewHost.ts`, `previewSessionIpc.ts`, `previewSessions.ts`, `PreviewPanel.vue` | Isolated |
| 1 (parallel) | **WS56-4: Saved workspace mode clobber fix & per-space persistence** | `stores/layout.ts`, `stores/layoutStorage.ts` + tests | Isolated |
| 1 (parallel) | **WS56-5: Kanban Escape layering & Settings Card Properties overhaul** | `KanbanPanel/Board/ListView.vue`, `SettingsKanban.vue` | Touches `SettingsKanban.vue` (coordinate with WS56-6) |
| 2 (after 5) | **WS56-6: Dead settings removal & unused-key test guard** | `src/shared/settings/*`, `SettingsKanban.vue`, tests | Touches settings schema |
| 2 (parallel) | **WS56-7: Modern contextual Chat Busy Indicator** | `src/shared/chat/liveActivity.ts`, `GeneratingIndicator.vue`, `Chat.vue` / `AgentMessage.vue` | Re-exports into Familiar `liveActivity.ts` |
| 3 (parallel) | **WS56-8: Platform & compact-keyboard shortcut pass** | `src/shared/shortcuts.ts`, `shortcutMatch.ts`, `useAppShortcuts.ts`, `WindowManager.ts`, `PreviewViewHost.ts`, `KeyboardShortcutsSettings.vue` | Coordinate `PreviewViewHost.ts` after WS56-3 |
| 3 (parallel) | **WS56-9: Bug Reporting P1 (Scrubber, Modal, Toast Report, Agent Chat)** | `DiagnosticsLog.ts`, `bugReportBundle.ts`, `notifyError.ts`, `BugReportModal.vue`, `menuSchema.ts`, commands | Touches settings + IPC |
| 4 (after 9) | **WS56-10: Agent Diagnosis P2 (Read-only diagnosis & opt-in Fork/Draft PR)** | `DiagnosisWorkspaceService.ts`, IPC handlers, Bug Report chat actions, settings | Builds on WS56-9 |
