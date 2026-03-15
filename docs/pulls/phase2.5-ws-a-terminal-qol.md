# WS-A-1: Terminal UX Fixes

**Branch:** `phase2.5/ws-a-terminal-qol`
**Card:** https://www.notion.so/323735a359b281ce9defe0eb869eca5d
**Phase:** 2.5 — QoL and Polish Pass #1

## Summary

Five targeted UX fixes in the terminal panel. No new IPC channels, no structural changes — all fixes are scoped to existing components and the main process lifecycle.

- **Shortcut auto-spawns terminal** — `Ctrl+\`` now opens the panel and spawns a fresh shell when no tabs exist. When tabs already exist it just toggles visibility, unchanged.
- **Auto-focus on new tab** — xterm receives keyboard focus whenever a new tab is created, whether via the `+` button or the keyboard shortcut. Button path uses `setTimeout(0)` to win the focus race against Reka UI's ARIA tab management; shortcut path uses an `immediate` watcher on `pendingFocusTabId`.
- **Last tab close collapses panel** — Closing the final terminal tab now collapses the panel automatically instead of leaving an empty state.
- **Font from editor settings** — `TerminalTab` reads `fontFamily` and `fontSize` from `useEditorSettings()` at mount time instead of hard-coding `Space Mono 13px`. Each new tab picks up the current settings value.
- **Clean PTY shutdown** — Closing the app with terminals open no longer produces OS error dialogs. Fixed two root causes: (1) the `close` event handler now snapshots `ptyRegistry` with `Array.from` before killing to avoid Map iterator skipping; (2) async `onData`/`onExit` PTY callbacks are guarded with `!mainWindow.isDestroyed()` to prevent throwing on a destroyed-but-non-null `BrowserWindow`.

## Files Changed

- `src/main/index.ts` — PTY `close` handler + `isDestroyed()` guards on IPC send callbacks
- `src/renderer/src/App.vue` — `Ctrl+\`` shortcut handler: auto-spawn + panel re-open focus signal
- `src/renderer/src/components/TerminalPanel.vue` — last-tab collapse, `handleNewTerminal` with `setTimeout(0)` focus, `tabRefs` map for `defineExpose` access
- `src/renderer/src/components/TerminalTab.vue` — font from settings, `pendingFocusTabId` watcher, `defineExpose({ focus })`
- `src/renderer/src/stores/terminal.ts` — `pendingFocusTabId` state field, set in `openTab()`

## Test Plan

- [ ] `Ctrl+\`` with panel hidden and no tabs → panel opens, fresh terminal spawns, xterm has focus
- [ ] `Ctrl+\`` with panel hidden and tabs exist → panel opens, no new terminal, active terminal has focus
- [ ] Click `+` button (or `add_tab` in UTabs) → new terminal spawns with keyboard focus
- [ ] Close last terminal tab via X → panel collapses automatically
- [ ] Open Settings → change font family/size → open new terminal tab → verify font matches
- [ ] Open multiple terminals → close app → no OS error dialogs
