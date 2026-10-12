---
taskId: 01M4PXVS7DPQVXJB01EAJBZC4N
title: >-
  Agent reach: preview_start reveals the panel, waits for ready, wakes; honest
  errors
status: in-review
priority: high
labels:
  - main
  - renderer
  - preview
  - mcp
  - bug
  - agents
workstream: WS18
workstreamId: WS18-7
dependsOn:
  - 01M4PXVBFAMR131YX250NSS01X
  - 01M4PXWHTJRGAKMHVNZXPJDQZG
effort: high
order: 153
created: '2026-10-12T02:07:59.208Z'
updated: '2026-10-12T15:07:54.728Z'
---
**Agent:** _tbd_ (effort: high) · let agents use the preview without the user opening the panel first.

**Goal:** From a cold app (Preview panel closed or never opened), an agent can call `kleron_preview_start`, get back a ready URL, and immediately screenshot. Calling `start` on a running preview reveals it. Every failure says exactly what is wrong and what to do next.

### Scope
- **Reveal channel.** Add `KLERON_OPEN_PREVIEW_CHANNEL`, broadcast from main. Mirror `KLERON_OPEN_DOC_CHANNEL` (`kleron-tools/wiki.ts:139`) → `useWikiOpenHandlers`.
  - The renderer handler calls `layout.ensurePanel('preview')` and activates the tab without taking keyboard focus from chat.
  - Whitelist the channel in preload.
- **Surface wait.** Add `waitForSurface(sessionId, timeoutMs)` on `PreviewSessionManager`. It resolves once `lastVisible` is true and `lastBounds` is non-zero. This relies on WS18-9 making the renderer report visibility honestly.
- **`kleron_preview_start` as an idempotent ensure (D5).**
  - Reuse the target root's session. `sleeping` → `wake()`. `crashed` / `stopped` → `start()`.
  - Then reveal the panel and wait for `ready`, bounded at ~40 s (the agent CLIs abandon tool calls at 60 s).
  - Return `{ url, status, sessionId, previewable }`. If still `starting` at the cap, return that honestly with a hint to poll `kleron_preview_status`.
- **Paint-dependent tools reveal (D6).** `screenshot`, `click` and `type` reveal the panel and `waitForSurface` when the view is hidden or 0×0, before acting. `snapshot`, `console` and `network` never reveal.
- **One session picker.** A single `targetSession()` helper for every tool: target root first, then prefer `ready` > `starting` > `sleeping`. This replaces the disagreeing `readyPreviewSession` / first-non-crashed lookups. `status` stops reporting `starting` as running.
- **Honest errors (D7).**
  - "No preview" from `console` and `network` becomes `isError` (`kleron-tools/preview.ts:348-353`, `:385-390`).
  - Errors distinguish *not started*, *starting*, *hidden/zero-size* and *crashed*. Fix `previewScreenshot.ts:125-128`, which blames a closed panel for everything.
- **http-agentic.** Add `kleron_preview_start` and `kleron_preview_status` to the curated set (`curatedKleronToolNames.ts`). The curated navigate, snapshot and console tools already tell the model to call start. After WS18-6, start is safe to curate.
- **B9.** `clearKleronToolConversation` should broadcast the revoke the same way `revokeAgentPreviewControl` does. Confirm the stale "agent is driving" indicator first.
- **Steer text.** Update it: start now really does return the URL.

### Verify
- **Cold app** (panel never opened, kleron-site active): the agent calls start, the panel appears, and the tool returns a `ready` URL. An immediate screenshot shows the current page.
- **Closed panel:** close the panel, then have the agent screenshot. The panel reappears and the frame is current, not a retained one.
- **Sleeping session:** with the session cap reached (the second session sleeps the first), start on the first session wakes it.
- **Keyboard focus:** chat keeps focus throughout every reveal.
- **No preview running:** console returns `isError`.
- **Local model:** a curated http-agentic model can start the preview and snapshot it.
- Electron-free unit tests for the session picker and the error classification.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] §2.2, decisions D5–D7, findings B1–B9, open question Q1 (no auto-reveal setting).

### Lifecycle / sign-off
Depends on WS18-6 (shares `kleron-tools/preview.ts`) and WS18-9 (needs honest visibility reports). Adds wait helpers to `PreviewSessionManager.ts`, so it blocks WS18-8. Branch `ws18/agent-reach`.
