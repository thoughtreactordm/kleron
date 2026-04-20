# feat: WS-1 Terminal Integration + WS-2 File IPC

**Branch:** `phase1/terminal-integration-panel` → `main`

## Summary

- Implements the main process PTY registry (`Map<string, IPty>`) with full IPC handler suite: `terminal:spawn`, `terminal:input`, `terminal:resize`, `terminal:kill`, plus push channels `terminal:data` and `terminal:exit`
- Shell resolution in main process: prefers `pwsh` (PowerShell 7+), falls back to `powershell.exe` on Windows; `bash` on other platforms
- All live PTYs are cleaned up on `before-quit`
- Exposes terminal IPC API through preload contextBridge with TypeScript declarations
- Replaces the `TerminalPanel.vue` stub with a real tab strip driven by `useTerminalStore`
- Adds `TerminalTab.vue` with xterm.js + FitAddon for interactive terminal rendering
- Implements Pinia `useTerminalStore` with `openTab`, `closeTab`, `setActive`
- Adds file IPC handlers (`fs:readFile`, `fs:writeFile`, `fs:ensureDir`, `fs:exists`) with path traversal protection against the current project root
- Flattens preload API surface to avoid contextBridge nested-object serialization issues

## What This Unlocks

Completes **WS-1 Terminal Integration** and **WS-2 File IPC** from the Phase 1 Orchestration Plan. The full PTY-to-xterm.js pipeline is operational: users can open multiple interactive terminal sessions, switch between tabs, resize the panel, close tabs (killing the underlying PTY process), and see exit codes on exited tabs. File read/write channels are ready for the Spec editor. This unblocks WS-3 (Timeline), WS-4 (Spec View), WS-5 (Chat View), and WS-6 (Kick-off Action).

## Kanban Cards Completed

| ID   | Task                                              | Workstream     |
| ---- | ------------------------------------------------- | -------------- |
| P1-1 | node-pty — native module setup                    | WS-0: Setup    |
| P1-2 | Install xterm + @xterm/addon-fit                  | WS-1: Terminal |
| P1-3 | Main process — PTY registry + IPC handlers        | WS-1: Terminal |
| P1-4 | Preload — terminal IPC channels + types           | WS-1: Terminal |
| P1-5 | useTerminalStore — Pinia tab state                | WS-1: Terminal |
| P1-6 | TerminalTab.vue — xterm mount + event wiring      | WS-1: Terminal |
| P1-7 | TerminalPanel.vue — real tab strip implementation | WS-1: Terminal |
| P1-8 | Main process — file IPC handlers                  | WS-2: File IPC |
| P1-9 | Preload — file IPC channels + types               | WS-2: File IPC |

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Click + to open a new terminal; shell renders and accepts input
- [ ] Type commands in terminal; output renders correctly
- [ ] Resize terminal panel; xterm viewport resizes via FitAddon
- [ ] Open multiple tabs; switch between them with content preserved
- [ ] Close tab; PTY killed, tab removed from strip
- [ ] Run `exit` in shell; tab shows exit code badge and dimmed style
- [ ] Close app; no orphaned PTY processes remain
- [ ] `fs:readFile` / `fs:writeFile` round-trip within project directory
- [ ] Path outside project root is rejected by file handlers

## Changes

| File                                            | Change                                                                                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/index.ts`                             | PTY registry, shell resolution, terminal IPC handlers, `before-quit` cleanup, file IPC handlers with `assertWithinProject` guard, `currentProjectPath` tracking |
| `src/preload/index.ts`                          | Flat terminal API (`terminalSpawn`, `onTerminalData`, etc.) + file API (`fsReadFile`, `fsWriteFile`, etc.)                                                      |
| `src/preload/index.d.ts`                        | Type definitions for terminal and file APIs                                                                                                                     |
| `src/renderer/src/types/terminal.ts`            | `TerminalTab`, `TerminalShell`, `TerminalTabStatus` types                                                                                                       |
| `src/renderer/src/types/index.ts`               | Re-export terminal types                                                                                                                                        |
| `src/renderer/src/stores/terminal.ts`           | Pinia store: tabs, activeTabId, openTab, closeTab, setActive                                                                                                    |
| `src/renderer/src/components/TerminalTab.vue`   | xterm.js + FitAddon; wires data/input/resize IPC                                                                                                                |
| `src/renderer/src/components/TerminalPanel.vue` | Tab strip, + button, per-tab close, active `TerminalTab`                                                                                                        |

## Dependencies

Requires `phase1/node-pty-setup` (node-pty) and `phase-1/terminal-integration` (xterm.js deps) to be merged first, or their changes to be present in the base branch.
