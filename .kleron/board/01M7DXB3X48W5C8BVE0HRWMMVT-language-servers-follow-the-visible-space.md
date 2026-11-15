---
taskId: 01M7DXB3X48W5C8BVE0HRWMMVT
title: Language servers follow the visible space
status: in-progress
priority: medium
labels:
  - p2
workstream: WS35
workstreamId: WS35-14
dependsOn:
  - 01M7DX9XGQD99CAX7GDXYD6V0M
  - 01M7DXAN927VVV8SG9KT85Z6SD
order: 0
created: '2026-11-14T20:52:48.674Z'
updated: '2026-11-15T00:05:12.445Z'
---
Spec: [[spec-hub]] (H23; P2 findings, card P2-f).

Language servers were the largest per-space cost measured: 836 MB for the TS and Vue servers on this repo. They serve only the visible space's open editors.

## Scope
- `LanguageServerManager` stops assuming one `_projectRoot`. Servers are tracked per space.
- When a space is hidden, start a grace timer of about 2 minutes. If it is still hidden when the timer runs out, dispose that space's servers. A quick Hub peek or a hop between spaces keeps them.
- On show, reattach the open documents (`rebuildRegistry` already reattaches `openDocuments`). Servers still start only when a file of their language is open.
- The renderer LSP bridge (`codemirror/lsp/bridge.ts`) clears diagnostics, statuses and versions for a space whose servers were disposed, so stale squiggles don't come back.
- If the grace period should be a setting, it is `editor.lsp.hiddenGraceSeconds`, `tier: 'ungated'`. Otherwise use a constant with a comment.

## Done when
- After a space has been hidden longer than the grace period, its server processes are gone (check the process list), and returning restores diagnostics.
- A round trip to the Hub inside the grace period doesn't restart tsserver.
