---
taskId: 01M6EFMMZQEX2P2E8QVQGSCCRX
title: Upgrade Electron 39 → supported major
status: backlog
priority: high
labels:
  - electron
workstream: WS33
workstreamId: WS33-2
dependsOn:
  - 01M6EFMDADBZ8K0AGFEN0YWJV1
order: 174
created: '2026-11-02T15:56:53.619Z'
updated: '2026-11-02T15:56:53.619Z'
---
## Why

Electron 39 is end-of-life and has open sandbox and protocol-handler advisories. The probe card picks the target and lists the breaking changes. See `spec-electron-upgrade`.

## Scope

- Bump `electron` to the target from the probe, plus `electron-vite` / `electron-builder` / `@electron/rebuild` if the probe calls for it.
- Make `postinstall` rebuild `better-sqlite3` cleanly against the new ABI, and confirm `node-pty` loads.
- Work through every row in the probe's breaking-change table.
- Re-check `webPreferences` on every window and view (`WindowManager`, `PopoutWindowManager`, `PreviewSessionManager`, the artifact view): `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` stay in force, and any new defaults are accounted for.
- Re-check `setWindowOpenHandler` / popup handling and the `kleron-artifact://` scheme privileges against the fixed advisories.
- Run the headless Electron CDP smoke harness for Preview readback.

## Done when

- `npm run lint && npm run typecheck`, `npx vitest run` green
- `npm audit` shows no `electron` / `extract-zip` findings
- App boots in dev and packaged (test the packaged tree from /tmp; see the asar false-pass memory note), with chat, terminal, git, preview, artifacts, the editor's LSP and speech I/O all working
- Version bump in its own commit if this lands as a minor

Platform-by-platform verification is a separate card.
