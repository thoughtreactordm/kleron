---
taskId: 01M4PXXJKWPCE18X1FNWEYN522
title: >-
  Preview: manual URL mode, detection-driven default config, port/health
  handling, smarter URL detection
status: in-review
priority: low
labels:
  - main
  - renderer
  - preview
  - feature
workstream: WS18
workstreamId: WS18-12
dependsOn:
  - 01M4PXVBFAMR131YX250NSS01X
  - 01M4PXW59CH6J03K56J4HTNAEJ
effort: medium
order: 1
created: '2026-10-12T02:08:57.976Z'
updated: '2026-10-12T15:34:17.948Z'
---
**Agent:** _tbd_ (effort: medium) · close the UI-side gaps that make starting a preview fragile.

**Goal:** The user can point the preview at a server that is already running. The panel's default command comes from detection instead of a blanket `npm run dev`. Port conflicts and dead servers produce actionable failures, and URL detection picks the right line.

### Scope
- **G1: manual URL.** Support a session with a URL but no command. The url-not-detected error already promises this (`PreviewSessionManager.ts:440-441`), but `start()` currently requires a dev command (`:291-299`).
  - Reuse the existing `static` session path where it fits, but on the default browser session rather than an artifact partition.
  - UI: a URL entry in the empty and crashed states.
  - Manual URLs are user-entered only. The agent-facing origin rules in [[spec-agent-driven-preview]] §5 still apply to navigation.
- **G2: detection-driven defaults.** Seed the default preview config from `detectSupport`. Today `PreviewConfigService.ts:8-11` always defaults to `npm run dev`.
  - For `native` and `none` folders, show a "nothing to preview here" `PanelEmpty` with a "Configure a command anyway" action that opens Settings → Preview.
  - `detectSupport` is exposed to the renderer (`previewSessions.ts:197-226`) but has no callers yet.
- **G4: ports and health.**
  - Spot `EADDRINUSE` / "port in use" in PTY output and fail with an actionable message.
  - After `ready`, treat `did-fail-load` with a connection-refused error as the server dying: mark the session crashed with a clear message. Avoid adding a new status unless it's really needed.
- **G5: URL detection.** In `previewUrlDetector.ts`:
  - prefer framework "Local:" / "ready" lines over the first localhost URL in the output (`:91`)
  - support `[::1]`
  - strip OSC-8 hyperlinks

  Extend the existing tests.

### Verify
- Start `nuxt dev` in a terminal, then point the preview at its URL: it attaches without spawning anything.
- Open the kleron folder: "nothing to preview here" shows, and Configure works.
- Start a second server on a taken port: the actionable failure appears.
- Kill the dev server from outside: the session goes to crashed with a clear message.
- Detector unit tests cover the new cases.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] decision D1, findings G1, G2, G4 and G5. (G3 is in WS18-9.)

### Lifecycle / sign-off
Depends on WS18-6 (classification) and WS18-8 (the manager start path). Branch `ws18/preview-manual-url`.
