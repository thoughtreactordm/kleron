---
taskId: 01M3CFQYMJT0TXGMTH32PG5044
title: 'diagnostics: log long tasks to find the intermittent typing lag'
status: in-review
priority: high
labels:
  - diagnostics
  - performance
  - renderer
  - investigation
workstream: WS25
workstreamId: WS25-6
effort: medium
order: 15
created: '2026-09-25T14:33:07.463Z'
updated: '2026-09-25T20:51:22.816Z'
---
**Sometimes typed text appears well behind the keystrokes. We have no data on why.**

`diagnostics.jsonl` records no long tasks or frame stalls, so nothing shows what the UI thread is doing when input falls behind. The 2026-09-25 review found three plausible causes, none of them proven:

1. **Main process blocked.** Keystrokes pass through Electron's main process. A blocked main process freezes input everywhere. Known cause: the synchronous shell probe on each terminal or agent spawn, about 0.85–2 s (separate WS25 card).
2. **Renderer blocked while streaming.** Michael's `FILE_REF_RE` in `utils/markdownFileRef.ts` backtracks exponentially, and streaming re-renders the text part on every chunk (separate upstream card).
3. **Composer work per keystroke.** Not reviewed: the chat input is Michael's code.

## Work

1. **Renderer long tasks.** In `src/renderer/src/diagnostics/install.ts`, add a `PerformanceObserver({ type: 'longtask', buffered: true })`. Log every task of 50 ms or more with duration, start time and current context: whether any conversation is streaming, the active panel, and whether an input or textarea has focus.
   - Rate-limit it, and aggregate bursts into one line.
   - Use the existing ring buffer and report path. Don't add a parallel logger.
2. **Main-process stall probe.** In `src/main/diagnostics/mainDiagnostics.ts`, add an event-loop lag probe. Either `perf_hooks.monitorEventLoopDelay`, or a timer that measures its own drift and logs anything over 100 ms.
3. **Keep it cheap.** Gate both behind the existing `diagnostics` mode, as the rest of the diagnostics are. The observers themselves must not add work per keystroke.
4. **Two small dev-only fixes in the same file:**
   - `install.ts:152,249` reads `document.body.innerText.length`, which forces a layout of about 200k characters of page text on every health probe and on every HMR update, even with diagnostics off. Use `textContent`, and gate `:249` behind `diagnosticsEnabled()`.
   - `DiagnosticsLog.ts:142` calls `appendFileSync`, which opens and closes the file for every line (103 µs, against 3.1 µs for `writeSync` on an fd kept open). Open it once, and reopen on `rotate()`.

## Then

Use Kleron normally for a day. Correlate the long-task lines with agent starts, streaming and typing, and file cards for whatever shows up.

## Verification

`npm run lint && npm run typecheck`. Live: start a terminal, and confirm a main-process stall line appears. Stream a reply, and confirm the long tasks it produces appear with streaming context.

Report: findings S9 and M7, plus the typing-lag follow-up.
