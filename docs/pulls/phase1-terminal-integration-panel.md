# feat: TerminalPanel.vue — real tab strip implementation

**Branch:** `phase1/terminal-integration-panel` → `main`

## Summary

- Replaces the `TerminalPanel.vue` stub with a real tab strip driven by `useTerminalStore`
- Adds `TerminalTab.vue` with xterm.js + FitAddon for interactive terminal rendering
- Exposes terminal IPC API (`terminal:spawn/input/resize/kill/data/exit`) via preload
- Implements Pinia `useTerminalStore` with `openTab`, `closeTab`, `setActive`

## What This Unlocks

Completes WS-1 Terminal Integration from the Phase 1 Orchestration Plan. Users can open multiple PowerShell/Bash terminals, switch between tabs, close tabs (which kills the underlying PTY), and see exit codes on exited tabs.

## Acceptance Criteria

- [x] + button opens a new terminal (PowerShell on Windows, Bash otherwise)
- [x] Tabs switch correctly between active terminals
- [x] Closing a tab removes it and kills the PTY
- [x] Exited tabs show visual indicator with exit code badge

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Click + to open a new terminal; shell renders and accepts input
- [ ] Resize terminal panel; xterm viewport resizes via FitAddon
- [ ] Switch between tabs; content preserved
- [ ] Close tab; PTY killed, tab removed
- [ ] Run `exit` in shell; tab shows exit code badge and dimmed style

## Changes

| File | Change |
|---|---|
| `src/preload/index.ts` | Add `terminal` API: spawn, input, resize, kill, onData, onExit |
| `src/preload/index.d.ts` | Type definitions for terminal API |
| `src/renderer/src/types/terminal.ts` | `TerminalTab` and related types |
| `src/renderer/src/stores/terminal.ts` | Pinia store: tabs, activeTabId, openTab, closeTab, setActive |
| `src/renderer/src/components/TerminalTab.vue` | xterm.js + FitAddon; wires data/input/resize IPC |
| `src/renderer/src/components/TerminalPanel.vue` | Tab strip, + button, per-tab close, active `TerminalTab` |

## Dependencies

Requires `phase1/node-pty-setup` (node-pty) and `phase1/terminal-integration` (xterm.js deps) to be merged first, or their changes to be present in the base branch.
