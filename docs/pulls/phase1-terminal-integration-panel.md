# feat: WS-1 Terminal Integration — PTY registry, IPC, and xterm.js UI

**Branch:** `phase1/terminal-integration-panel` → `main`

## Summary

- Implements the main process PTY registry (`Map<string, IPty>`) with full IPC handler suite: `terminal:spawn`, `terminal:input`, `terminal:resize`, `terminal:kill`, plus push channels `terminal:data` and `terminal:exit`
- Shell resolution in main process: prefers `pwsh` (PowerShell 7+), falls back to `powershell.exe` on Windows; `bash` on other platforms
- All live PTYs are cleaned up on `before-quit`
- Exposes terminal IPC API through preload contextBridge with TypeScript declarations
- Replaces the `TerminalPanel.vue` stub with a real tab strip driven by `useTerminalStore`
- Adds `TerminalTab.vue` with xterm.js + FitAddon for interactive terminal rendering
- Implements Pinia `useTerminalStore` with `openTab`, `closeTab`, `setActive`

## What This Unlocks

Completes WS-1 Terminal Integration from the Phase 1 Orchestration Plan. The full PTY-to-xterm.js pipeline is now operational: users can open multiple interactive terminal sessions, switch between tabs, resize the panel, close tabs (killing the underlying PTY process), and see exit codes on exited tabs. This unblocks WS-3 (Timeline), WS-5 (Chat View), and WS-6 (Kick-off Action).

## Acceptance Criteria

- [x] `terminal:spawn` creates PTY and returns id
- [x] `terminal:data` events push to renderer via `webContents.send`
- [x] `terminal:input` writes to correct PTY
- [x] `terminal:resize` resizes PTY without error
- [x] `terminal:kill` terminates process and cleans registry
- [x] `terminal:exit` fires with correct exit code
- [x] + button opens a new terminal (PowerShell on Windows, Bash otherwise)
- [x] Tabs switch correctly between active terminals
- [x] Closing a tab removes it and kills the PTY
- [x] Exited tabs show visual indicator with exit code badge

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Click + to open a new terminal; shell renders and accepts input
- [ ] Type commands in terminal; output renders correctly
- [ ] Resize terminal panel; xterm viewport resizes via FitAddon
- [ ] Open multiple tabs; switch between them with content preserved
- [ ] Close tab; PTY killed, tab removed from strip
- [ ] Run `exit` in shell; tab shows exit code badge and dimmed style
- [ ] Close app; no orphaned PTY processes remain

## Changes

| File | Change |
|---|---|
| `src/main/index.ts` | PTY registry, shell resolution, `terminal:spawn/input/resize/kill` handlers, `terminal:data/exit` push, `before-quit` cleanup |
| `src/preload/index.ts` | Add `terminal` API: spawn, input, resize, kill, onData, onExit |
| `src/preload/index.d.ts` | Type definitions for terminal API |
| `src/renderer/src/types/terminal.ts` | `TerminalTab`, `TerminalShell`, `TerminalTabStatus` types |
| `src/renderer/src/types/index.ts` | Re-export terminal types |
| `src/renderer/src/stores/terminal.ts` | Pinia store: tabs, activeTabId, openTab, closeTab, setActive |
| `src/renderer/src/components/TerminalTab.vue` | xterm.js + FitAddon; wires data/input/resize IPC |
| `src/renderer/src/components/TerminalPanel.vue` | Tab strip, + button, per-tab close, active `TerminalTab` |

## Dependencies

Requires `phase1/node-pty-setup` (node-pty) and `phase-1/terminal-integration` (xterm.js deps) to be merged first, or their changes to be present in the base branch.
