---
status: investigating
trigger: "Investigate why timeline events don't persist across a full app close and restart"
created: 2026-03-20T00:00:00Z
updated: 2026-03-20T00:00:00Z
---

## Current Focus

hypothesis: Multiple issues compound to prevent timeline persistence
test: Traced full save/load flow across all files
expecting: Identified root causes
next_action: Report findings

## Symptoms

expected: Timeline events persist across app close and restart
actual: Timeline events lost on restart
errors: none reported
reproduction: Close app, reopen, timeline is empty
started: unknown

## Eliminated

## Evidence

- timestamp: 2026-03-20
  checked: timeline.ts persistCurrentRun and loadPersistedHistory
  found: Store key uses `timeline.${projectPath}` — dot notation in electron-store splits on dots. Windows paths with dots in folder names would break the key lookup.
  implication: Potential key mismatch for paths containing dots, though most basic paths work.

- timestamp: 2026-03-20
  checked: terminal.ts closeTab vs onTerminalExit handler
  found: closeTab() removes tab from array (splice) BEFORE the async terminal:exit event returns from main. When onTerminalExit fires, allTabs.find() returns undefined. persistCurrentRun never called for manually-closed tabs.
  implication: If user closes agent tab manually, persistence is skipped entirely.

- timestamp: 2026-03-20
  checked: main/index.ts before-quit handler
  found: before-quit kills all PTYs synchronously. onExit sends terminal:exit to renderer, but persistCurrentRun is async (2 IPC round-trips). The app shuts down before the async store writes complete.
  implication: On app quit, even naturally-exited agents with tabs still visible won't get persisted if they haven't already been persisted.

- timestamp: 2026-03-20
  checked: App.vue watcher on currentProject
  found: loadPersistedHistory is correctly wired via immediate watcher + project:reopen IPC. Load path is correct.
  implication: Load side is fine. Problem is exclusively on the save side.

- timestamp: 2026-03-20
  checked: Normal agent exit flow (agent finishes while app stays open)
  found: onTerminalExit fires, tab still in array, persistCurrentRun called with correct args. This path DOES work.
  implication: Persistence works ONLY when agent exits naturally AND app is not simultaneously closing.

## Resolution

root_cause: |
  PRIMARY: persistCurrentRun is only called inside onTerminalExit handler (terminal.ts:110).
  This works ONLY when an agent process exits naturally while the app stays running.

  Two scenarios cause data loss:

  1. APP QUIT RACE CONDITION (most likely cause): When user closes the app, before-quit
     kills all PTYs (main/index.ts:638-644). The onExit callback tries to send terminal:exit
     to the renderer, and even if it arrives, persistCurrentRun makes 2 async IPC calls
     (storeGet then storeSet). The main process shuts down before these complete.

  2. MANUAL TAB CLOSE: closeTab() (terminal.ts:202-203) calls terminalKill then immediately
     splices the tab from the array. When the async terminal:exit event returns, allTabs.find()
     returns undefined, so persistCurrentRun is never reached.

  SECONDARY CONCERN: The electron-store key `timeline.${projectPath}` uses dot notation.
  electron-store defaults accessPropertiesByDotNotation to true, so dots in the project path
  (e.g. C:\Users\Joe\.config\myproject) would split the key incorrectly. This is a latent bug
  but not the primary cause for most users.

fix:
verification:
files_changed: []
