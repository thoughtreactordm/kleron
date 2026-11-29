---
taskId: 01M3J58XBZREXEY0C69PRNYYNK
title: Audit diagnostics coverage so every user-visible flow leaves a log line
status: todo
priority: medium
labels:
  - diagnostics
  - qa
workstream: WS26
workstreamId: WS26-9
order: 34
created: '2026-09-27T19:25:35.605Z'
updated: '2026-11-10T22:10:37.941Z'
---
**Goal: a QA pass can be checked from `diagnostics.jsonl` alone. Every flow a tester can see work or fail leaves at least one line, following the WS26-7 conventions.**

Rules: AGENTS.md → **Architecture Conventions → Diagnostics** (levels, the tag list, repeats, swallowed errors, context IDs).

B0 prod-build QA (2026-09-27) couldn't confirm or rule out several results from the log, because the flows behind them record nothing. WS26-6 closes the gaps B0 actually hit: space lifecycle (formerly project switches), the checkout confirm and chat-db skips. This card covers the rest of the app. It depends on WS26-6 (the `diagEvent` renderer helper and the space lifecycle records) and WS26-7 (the conventions and registered tags).

### Known gaps
Carried over, re-checked 2026-11-27:
- **Language servers:** still no tsserver, Vue or LSP lines in the log. The only LSP output is `console.debug` (`LanguageServerService.ts`, `lsp/transport.ts`), which the tee drops. S5 hover and completion problems can't be diagnosed from the log.
- **Grey window after a reload (P5):** the main-process hooks in `src/main/diagnostics/mainDiagnostics.ts` now record `window:did-fail-load`, `window:render-process-gone`, `window:unresponsive` and `window:preload-error`, plus `window:created`, `window:navigation` and `window:did-finish-load`. The renderer adds `page:load` and `page:unload`. Not re-tested: find which path produced a grey window without firing any of them.
- **Dialogs and modals that close without an answer.** The checkout-confirm pattern from WS26-6 should apply to every confirm dialog, including the other `useOverlay` modals (`ClearRunHistoryModal`, `FileCollisionModal`, `KanbanDeleteCardModal`, `ExperienceModeSwitchModal`).
- **Layout presets and dock changes:** `dock:health` (`src/renderer/src/diagnostics/report.ts`) and the `chat-zone` trace (`chatZoneTrace.ts`) exist. Check whether they record which preset was applied and what state it started from.
- **Delegate routing:** `src/main/services/delegate/routeLog.ts` writes one route-log row per job (model, hops, outcome) to its own database, not to `diagnostics.jsonl`. Log the model that actually ran next to the one requested where a run can differ.
- **Terminal:** spawn, failure and exit lines in `src/main/terminal/TerminalManager.ts` are `[terminal:spawn]` console prefixes, not recorded tags. Add the shell and cwd chosen, and exit.

New since WS35 to WS37:
- **Space lifecycle:** open, show, hide, suspend, close and relaunch restore (see WS26-6).
- **Hub dispatch:** `hub:dispatch`, `hub:dispatch-hub`, `hub:dispatch-status` and `hub:dispatch-reply` in `src/main/ipc/hubDispatchHandlers.ts`. A woken space and a started chat leave no line.
- **Squad jobs and Discord connectors:** `src/main/familiar/` (`RunEngine.ts`, `squad/`, `connectors/discord/`). Job start, route, stuck, landed and connector connect or disconnect should each leave a line.
- **Notifications:** `src/main/services/notifications/` (focus gate, ntfy, OS). Record whether a notification was sent, suppressed by the focus gate, or failed.
- **Warm-grid freeze and thaw (WS35-12):** see `src/renderer/src/utils/freezeVueRoots.ts` and `stores/layout.ts`. Freeze and thaw leave no line, so a grid that comes back wrong can't be diagnosed from the log.
- **LSP follows the space (WS35-14):** `setVisibleSpace` and `closeSpace` in `LanguageServerService.ts` (~lines 1162 and 1178) start and stop servers silently.

### Work
1. List the user-visible flows and write down which log lines each should leave. The prod-build "test hub" S and P test set the first version of this card named was not found in the repo, wiki or docs. Confirm the test checklist source before starting.
2. Add the missing records with `getDiagnosticsLog().record` or `diagEvent`, using registered tags.
3. Add a regression check: a smoke script, or a checklist step, that runs the flows and asserts the expected tags appear.

### Acceptance
- [ ] The test checklist source is confirmed (the "test hub" was not found), and each of its S and P tests lists its expected log tags, which a packaged build emits.
- [ ] The known gaps above are closed or split into their own cards.
