---
taskId: 01KYDJY9F7WQGBEJ7XM0HVZZKY
title: ArtifactPanel (HTML) on WebContentsView + network allowlist
status: in-progress
priority: medium
labels:
  - artifacts
  - renderer
  - main
  - security
  - settings
workstream: WS14
workstreamId: WS14-5
dependsOn:
  - 01KYDJXEE805BWWZWWNY6K6339
  - 01KYDJXVGSSP9W69ABZTXT0RTD
effort: high
order: 0
created: '2026-07-25T21:29:46.215Z'
updated: '2026-07-26T00:03:59.255Z'
---
Render `html` artifacts on a partition-isolated `WebContentsView`, with a network policy that keeps them useful without granting agent-authored markup unrestricted egress. Spec: [[spec-artifacts]] §6.

### Scope
- Build `ArtifactPanel.vue` as a **PreviewPanel-style positioning shell** — the visible area is a bounds reference; the actual content is the OS-level `WebContentsView` overlay managed by main. Do not model this on MediaPanel; that's a renderer-side blob panel and the wrong pattern for HTML.
- Load `kleron-artifact://<id>/<version>` in a `kind: 'static'` session on partition `artifact:<id>`.
- **Network allowlist** via `session.webRequest.onBeforeRequest`: deny all remote origins except an allowlist (unpkg, cdn.jsdelivr.net, cdn.tailwindcss.com, fonts.googleapis.com, fonts.gstatic.com); deny `file://` and localhost outright. Unrestricted network was considered and rejected as a default.
- Editable allowlist settings key: `src/shared/settings/schema.ts` + defaults + a control in the relevant `src/renderer/src/components/settings/` tab (per CLAUDE.md, schema alone doesn't surface).
- Toolbar: reload, open-in-browser, save-as, screenshot, and a slot for the WS14-8 version switcher.

### Verify
- Artifact using Tailwind from an allowlisted CDN renders styled.
- Artifact fetching an arbitrary host is blocked; `file:///etc/passwd` is blocked; `http://localhost:*` is blocked.
- Partition isolation: app cookies/localStorage are not visible from the artifact.
- Panel bounds track correctly on resize, drag-to-move, and pop-out (check the known Mac off-screen-webview class of bug from WS9).
- `npm run lint && npm run typecheck`.

### Lifecycle
**Serialize against WS14-6** — both own `ArtifactPanel.vue`. Gates WS14-8, WS14-9. Push → in-review.
