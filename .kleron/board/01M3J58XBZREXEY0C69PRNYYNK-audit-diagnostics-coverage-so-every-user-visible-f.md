---
taskId: 01M3J58XBZREXEY0C69PRNYYNK
title: Audit diagnostics coverage so every user-visible flow leaves a log line
status: backlog
priority: medium
labels:
  - diagnostics
  - qa
workstream: WS26
workstreamId: WS26-9
effort: large
order: 126
created: '2026-09-27T19:25:35.605Z'
updated: '2026-09-27T19:25:35.605Z'
---
**Goal: a QA pass can be checked from `diagnostics.jsonl` alone. Every flow a tester can see work or fail leaves at least one line, following the WS26-7 conventions.**

B0 prod-build QA (2026-09-27) couldn't confirm or rule out several results from the log, because the flows behind them record nothing. WS26-6 closes the gaps B0 actually hit: project switches, the checkout confirm and chat-db skips. This card covers the rest of the app.

### Known gaps
- **Language servers:** no tsserver, Vue or LSP lines at all. S5 hover and completion problems can't be diagnosed from the log.
- **Grey window after a reload (P5):** no line at all, even though `did-fail-load`, `render-process-gone` and `unresponsive` are already hooked. Find which path produced a grey window without firing any of them.
- **Dialogs and modals that close without an answer.** The checkout-confirm pattern from WS26-6 should apply to every confirm dialog.
- **Layout presets and dock changes:** the crash is logged (`Invalid grid element`), but not which preset was applied or what state it started from.
- **Delegate routing:** log the model that actually ran next to the one requested.
- **Terminal:** spawn attempts, the shell and cwd chosen, and exit, not only failures.

### Work
1. List the user-visible flows (use the prod-build test hub S and P tests as the starting set) and write down which log lines each should leave.
2. Add the missing records with `getDiagnosticsLog().record` or `diagEvent`, using registered tags.
3. Add a regression check: a smoke script, or a test-hub step, that runs the flows and asserts the expected tags appear.

### Acceptance
- [ ] Every test-hub S and P test lists its expected log tags, and a packaged build emits them.
- [ ] The known gaps above are closed or split into their own cards.
