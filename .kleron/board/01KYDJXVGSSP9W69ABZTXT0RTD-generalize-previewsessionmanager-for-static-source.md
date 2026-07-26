---
taskId: 01KYDJXVGSSP9W69ABZTXT0RTD
title: Generalize PreviewSessionManager for static sources
status: in-review
priority: medium
labels:
  - artifacts
  - main
  - preview
  - webcontentsview
workstream: WS14
workstreamId: WS14-4
dependsOn:
  - 01KYDJWJMS48CMTM93H8CB4Q6X
effort: high
order: 5
created: '2026-07-25T21:29:31.928Z'
updated: '2026-07-26T00:01:27.539Z'
---
`PreviewSessionManager` is dev-server oriented — `start()` spawns a PTY and sessions are keyed to `projectRoot` / `worktreeId`. Artifacts need the same `WebContentsView` + CDP machinery pointed at a static URL with no server. Spec: [[spec-artifacts]] §6.

This is the prerequisite that makes WS14-9 (agent screenshots and iterates on its own artifact) possible at all — it's the reason WebContentsView was chosen over a plain sandboxed iframe.

### Scope
- `create({ kind: 'static' | 'dev-server', url?, ... })` in `src/main/preview/PreviewSessionManager.ts:185`.
- `start()` (`:230`) skips the dev-server PTY spawn and `customCwd` resolution entirely for `kind: 'static'`; mounts the view and attaches the CDP debugger directly against the supplied URL.
- Per-artifact session **partition** (`artifact:<id>`) so no cookies or storage are shared with the app.
- Preserve unchanged for both kinds: CDP attach, `capturePage` (`:630`), `sendCommand` (`:658`), `onCdpEvent` (`:693`), `setVisible` (`:795`), bounds positioning.
- Audit teardown paths that assume a PTY exists — `stop`, `sleep`, `wake`, `stopByProjectRoot`, and the worktree-removal hooks in `src/main/ipc/worktreeHandlers.ts`.

### Verify
- A `kind: 'static'` session mounts, loads a `kleron-artifact://` URL, and screenshots via `capturePage` with no dev server running.
- Existing dev-server preview sessions are unaffected — regression-check the Preview panel end to end.
- `stop`/`sleep`/`wake` on a static session don't throw on the missing PTY.
- `npm run lint && npm run typecheck`.

### Lifecycle
Runs parallel to WS14-2/WS14-3. Gates WS14-5. Push → in-review.
