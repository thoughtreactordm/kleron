---
taskId: 01KYTG0YH850D6H1HVJVK6M225
title: 'Pop-out windows: mount the command palette + global shortcuts'
status: in-progress
priority: medium
labels:
  - renderer
  - popout
  - palette
  - shortcuts
workstream: WS16
workstreamId: WS16-3
workstreamDependsOn:
  - WS9
effort: medium
order: 0
created: '2026-07-30T21:48:55.207Z'
updated: '2026-08-21T14:38:30.600Z'
---
**Agent:** _tbd_ (effort: medium) · a popped-out panel is a second-class window — no palette, no shortcuts.

**Goal:** A pop-out window is a full Kleron window for everything that isn't docking. Ctrl/Cmd+K opens the palette inside it, the mode shortcuts work, and selecting an entry does the right thing given the pop-out only hosts one panel.

### Current state (verified)
- `PopoutWindowManager.ts` opens a frameless `BrowserWindow` loading the renderer with `?popout=<panelId>`; `PopoutShell.vue` mounts a single panel from its `PANEL_COMPONENTS` map (`:25-40`) inside `<UApp>`/`<UTheme>`.
- `PopoutShell.vue` renders **no** `CommandPalette` and registers **no** shortcuts. It does call `useSettingsStore`/`initSettingsListener`, `useThemeSync`, `useAgentRunsStore`, `useGitStore`, `useWellbeingStore` — so the store bootstrap pattern is already established there.
- Every palette shortcut is registered in `App.vue` only — `commandPalette.open('command')` at `:413`, `'file'` at `:421`, `'terminal'` at `:429`, `'chat'` at `:437`, `:445`. `PopoutShell.vue` is a sibling mount, so it inherits none of them.
- `commandPalette.ts` store: `isOpen` + `mode` (`'file' | 'command' | 'terminal' | 'chat'`), `open(mode?)`, `close()`. It is a module-level Pinia store — **each window has its own instance**, so no cross-window coordination is needed.

### Scope
- Extract the palette shortcut registrations out of `App.vue` into a composable (e.g. `useCommandPaletteShortcuts()`), and call it from both `App.vue` and `PopoutShell.vue`. Do not copy-paste the bindings — a second copy will drift.
- Mount `<CommandPalette />` in `PopoutShell.vue`.
- **Decide what an action means in a pop-out.** Palette entries that open panels (`layoutStore` operations) have no dock to open into. Pick one and apply it consistently:
  - route the action to the main window over IPC (`popout:*` channels already exist in `PopoutWindowManager.ts` — add one), **or**
  - disable/hide dock-targeting entries when `isPopout` is true.
  The first is better UX; the second is honest and cheap. Either way, no entry may silently no-op.
- Audit the rest of `App.vue`'s global shortcuts while in there — anything genuinely global (theme toggle, settings) belongs in the shared composable too. Anything layout-specific stays in `App.vue`.
- Standing policy: no new settings keys expected, but if a "palette in pop-outs" toggle emerges, it goes in the schema + settings UI.

### Verify
- Pop out the Terminal panel, hit Ctrl/Cmd+K → palette opens inside the pop-out.
- Each mode prefix shortcut works in the pop-out.
- A palette entry that opens a panel behaves per the chosen decision — verified visibly, not assumed.
- Palette state in the pop-out and the main window are independent (open in one, the other stays closed).
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Related to WS9 (Layout & Panels) — coordinate if a WS9 card is touching `App.vue` shortcut registration. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws16/popout-palette`. Push → in-review.
