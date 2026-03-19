---
status: diagnosed
phase: 01-complete-phase-29
source: 01-01-SUMMARY.md, 01-02-SUMMARY.md, 01-03-SUMMARY.md, 01-04-SUMMARY.md, 01-05-SUMMARY.md, 01-06-SUMMARY.md
started: 2026-03-19T22:00:00Z
updated: 2026-03-19T22:00:00Z
---

## Current Test

[testing complete]

## Tests

### 1. Cold Start Smoke Test
expected: Kill any running dev server. Start the app fresh with `npm run dev`. Electron launches without errors, the main window appears, and the app reaches the normal idle state (startup screen or last project loaded) without crashing.
result: pass

### 2. Ollama Settings Panel
expected: Open Settings and navigate to the AI / Local Models section (formerly "Agents"). You should see fields for: Base URL (default http://localhost:11434), Default Model, and per-feature model overrides for Insights, Tab Naming, and Commit Draft.
result: pass

### 3. Command Palette: File Search (Ctrl+P)
expected: Press Ctrl+P. A modal palette opens in file search mode. Typing a filename filters results showing filename + relative path. Selecting a `.md` or `.spec` file opens the SPEC view; selecting any other file opens the CODE view.
result: pass

### 4. Command Palette: Command Mode (Ctrl+Shift+P / > prefix)
expected: Press Ctrl+Shift+P — the palette opens directly in command search mode. Alternatively, press Ctrl+P then type `>` — the palette switches to command mode. Commands appear with their labels and keyboard shortcuts.
result: issue
reported: "> appears in the command input, but there are no actual commands to be seen"
severity: major

### 5. Terminal Split Panes
expected: Open the terminal panel. A split button is visible in the terminal header. Clicking it adds a second pane side-by-side (max 3 panes). Each pane has its own terminal session. An X/close button on each pane closes it individually. Attempting to split beyond 3 panes does nothing (button disabled or ignored).
result: pass

### 6. Terminal Padding Setting
expected: Open Settings → Terminal → Behavior. A "Padding" number input is present (default 4, range 0–32). Changing the value updates the padding around terminal content in real-time. After changing, close and reopen the terminal panel — the terminal fills the full panel height without needing a manual resize or window drag.
result: pass

### 7. Terminal Tab Auto-Naming
expected: Open a terminal tab and run a recognizable command like `git status` or `npm install`. After a few seconds the tab title updates to reflect what's running (e.g., "git" or "npm"). If no recognized command fires within ~15s AND Ollama is running, the tab may get an AI-suggested name.
result: issue
reported: "Seems like only git and npm are detected after the PowerShell default. It also shows the same thing twice in each tab"
severity: major

### 8. Terminal Tab Inline Rename
expected: Double-click on a terminal tab's title. An inline text input appears in place of the title. Type a new name, press Enter to confirm (or Escape to cancel). The tab title updates to the new name.
result: pass

### 9. Insights Mode: Filter & Highlight
expected: In the file explorer header, click the Sparkles (✨) button. A popover appears with a query input. Type a query (e.g., "terminal components") and click Run. The file tree filters to show only relevant files; highlighted files get a small primary-colored dot indicator before their icon. The Sparkles button turns primary-colored when a view is active. Clicking the badge/clear button deactivates the view and restores the full file tree.
result: issue
reported: "works, but there is no way to save views"
severity: major

### 10. Draft Commit with Ollama
expected: Stage one or more files via the Version Control panel. The commit message textarea should have a "Draft" button in its trailing slot. Click Draft — a loading state appears while Ollama generates a conventional commit message from the staged diff. The generated message populates the textarea. If nothing is staged, the Draft button is disabled.
result: pass

## Summary

total: 10
passed: 7
issues: 3
pending: 0
skipped: 0

## Gaps

- truth: "Command search mode shows commands with labels and keyboard shortcuts"
  status: failed
  reason: "User reported: > appears in the command input, but there are no actual commands to be seen"
  severity: major
  test: 4
  root_cause: "CommandPalette passes the raw searchTerm (including the '>' prefix) to UCommandPalette's v-model:search-term, so Fuse.js tries to match '> foo' against command labels and finds zero results; effectiveQuery (which strips the prefix) is computed but never fed to UCommandPalette"
  artifacts:
    - path: "src/renderer/src/components/CommandPalette.vue"
      issue: "v-model:search-term bound to raw searchTerm instead of effectiveQuery; commands group missing ignoreFilter: true"
  missing:
    - "Add ignoreFilter: true to the commands group in the groups computed so UCommandPalette skips internal Fuse filtering and uses the already-filtered items array"

- truth: "Tab title updates to reflect detected command (16 patterns); tab title appears once per tab"
  status: failed
  reason: "User reported: Seems like only git and npm are detected after the PowerShell default. It also shows the same thing twice in each tab"
  severity: major
  test: 7
  root_cause: "Two separate bugs: (A) parseTabTitle is fed the raw cumulative outputBuffer which contains bare \\r carriage returns from PowerShell PTY overwriting characters, fragmenting multi-character command names so only short 3-letter words like 'git'/'npm' survive; (B) tabItems sets label: tab.title AND the #leading slot also renders tab.title, causing UTabs to render the title twice"
  artifacts:
    - path: "src/renderer/src/utils/terminalTitleParser.ts"
      issue: "stripAnsi does not collapse \\r-overwritten content; patterns matched against fragmented buffer text"
    - path: "src/renderer/src/stores/terminal.ts"
      issue: "parseTabTitle called on raw cumulative outputBuffer rather than line-buffered clean text"
    - path: "src/renderer/src/components/TerminalPanel.vue"
      issue: "tabItems sets label: tab.title while #leading slot also renders the title — UTabs renders both"
  missing:
    - "Strip bare \\r from buffer or match only against the last newline-terminated line before running patterns"
    - "Set label: '' in tabItems computed so UTabs does not render its own label span (let #leading slot own the title)"

- truth: "Insights views can be saved and reactivated from a saved views list"
  status: failed
  reason: "User reported: works, but there is no way to save views"
  severity: major
  test: 9
  root_cause: "The popover auto-closes immediately after runQuery activates a view (emits update:modelValue false on line 155), so the save-as UI is never visible; additionally the __unsaved sentinel is unreliable because Ollama always returns a name so the v-else-if save branch is never reached even if the popover stayed open"
  artifacts:
    - path: "src/renderer/src/components/InsightsPopover.vue"
      issue: "runQuery emits false (closes popover) right after activate(), hiding the save-as UI; save gate uses name.startsWith('__unsaved') but Ollama always returns a name string so gate is never truthy"
  missing:
    - "Remove the auto-close emit from runQuery so the save-as UI is visible after query completes"
    - "Replace __unsaved string sentinel with a boolean saved flag (or check activeView not in savedViews) to reliably show save UI for unsaved views"
