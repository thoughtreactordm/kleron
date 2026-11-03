---
taskId: 01M38PC2M57YGX3FX8BWBAV3ZR
title: >-
  Replace qrcode with a zero-dependency QR generator (drops the yargs v13 CLI
  stack from the asar)
status: in-review
priority: high
labels:
  - dependencies
  - supply-chain
  - remote-control
workstream: WS16
workstreamId: WS16-19
effort: medium
order: 1
created: '2026-09-24T03:12:00.636Z'
updated: '2026-11-03T19:52:33.264Z'
---
**Goal:** `qrcode` is imported exactly once, `src/renderer/src/components/RemoteControlModal.vue:56`, and used once, `QRCode.toCanvas(qrCanvas.value, urlValue, {...})` at line 81. For that one call it pulls ~28 transitive packages, most of them the 2019-era `yargs` v13 CLI stack (`yargs`, `yargs-parser`, `cliui`, `y18n`, `which-module`, `set-blocking`, `decamelize`, `find-up`, `p-locate`, `wrap-ansi`, `string-width`, `strip-ansi`, `ansi-regex`, ...). That is the package's command-line interface, which the app never invokes, riding into the asar. Abandoned micro-packages of exactly this class are what supply-chain attacks target.

### Scope
- Pick a zero-dependency generator. Candidate: `qrcode-generator` (0 deps). Before adopting, check on npm: dependency count really 0, last publish date, weekly downloads, and that it can render to the existing `<canvas>` (it produces a module matrix; drawing it is ~15 lines) or to an SVG string the modal can inline.
- Replace the import and the `toCanvas` call in `RemoteControlModal.vue`. Keep the same error-correction level and size the modal uses today.
- Remove `qrcode` and `@types/qrcode` from `package.json`, `npm install`.

### Tests
- A unit test that the generated matrix for a fixed URL is stable (snapshot of the module grid), so a future bump cannot silently change the encoding.

### Verify
- Remote Control modal renders a scannable code for a real session URL; scan it with a phone. This is the human-verify step.
- Lockfile diff shows the yargs stack gone (expect roughly 28 packages removed).
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Independent. Touches one component.

### Lifecycle / sign-off
Push → in-review → human-verify (phone scan).
