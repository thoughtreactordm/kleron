---
taskId: 01M1KWDQQNSM6616CHM6FRKNY6
title: 'Panel Widgets API tests — manifest, jail, origin, parsePanelId, layout restore'
status: in-progress
priority: medium
labels:
  - widgets
  - tests
workstream: WS3
workstreamId: WS3-7
dependsOn:
  - 01M1KWDH6Z7JM9HEDEX0PDYSWA
  - 01M1KWDQQBCME9D7V414365Z10
agent: claude-opus-4.8
effort: medium
order: 5
created: '2026-09-03T14:58:01.588Z'
updated: '2026-09-04T01:14:01.712Z'
---
**Agent:** _tbd_ (effort: medium) · [[panel-widgets-api-design]] verify slice. There are currently **zero** widget tests.

**Goal:** Lock the contract the other WS3 cards landed so a later loader/bridge change cannot silently reopen `srcdoc`/`*`, path escape, or layout-wipe.

### Scope
- `src/shared/__tests__/widgets.manifest.test.ts` (new) — `apiVersion` required for externals; `panel` additive; gadget-only manifests still valid; unknown permission keys rejected by the shared parser/validator WS3-6 owns.
- `src/shared/__tests__/panelId.test.ts` (extend or new) — `widget:todo` → kind `widget`; `todo` unchanged; colon-less ids do not false-positive; `widgetPanelId('todo') === 'widget:todo'`.
- `src/shared/__tests__/panelPolicy.test.ts` or layout test — a `SerializedDockview` whose panels include `widget:todo` does **not** trip `referencesUnknownPanel` (`layout.ts:606-608`) once `PANEL_METADATA.widget` exists.
- Main: protocol jail tests mirroring artifact protocol tests if present (`widgetProtocol` read of `../` and other-id → 400/404).
- Main: capability dispatcher — deny `settings.get('mcp.*')` / non-allowlisted keys; deny `shell.openExternal('file://...')`; allow https when granted; deny `fs.read` outside `data/`.
- Renderer (lightweight): origin check — a helper extracted from `registerExternal` drops messages with the wrong `event.origin`.

### Out of scope
- Playwright / full Dockview E2E (not required to close WS3; a human-verify triage card if we want it later).
- Testing Pokemon/Clock visual chrome.

### Verify
- New tests pass under the repo's existing unit-test command (vitest/electron-vite — match neighbors under `src/shared/__tests__/` and `src/main/services/artifacts/`).
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends WS3-5 **and** WS3-6 (needs parser, protocol, panel id, dispatcher). Last card on the WS3 critical path. Push → in-review. Design: [[panel-widgets-api-design]].
