---
taskId: 01M7DXBW6BM8FFBQYYS9EA7NJP
title: Claim refusal names the holder
status: in-review
priority: low
labels:
  - p2
workstream: WS35
workstreamId: WS35-19
dependsOn:
  - 01M7DX9XGQD99CAX7GDXYD6V0M
order: 22
created: '2026-11-14T20:53:13.545Z'
updated: '2026-11-15T19:48:30.129Z'
---
Spec: [[spec-hub]] (H28; P2, card P2-k).

With one claim per live space, the other Kleron instance (in practice the dev build against the packaged one, since one runs per userData) is refused more often. Say which one holds it.

## Scope
- Record which build holds a claim (packaged or dev) next to the pid in `open-projects.json` (`ProjectClaimRegistry.ts`).
- The refusal everywhere it appears (the Hub cards and rows, the strip, File > Open, the startup restore) says "Open in the packaged Kleron (pid 1234)" or "…in a dev build", rather than the generic "open in another Kleron window".
- Keep the existing stale detection (dead pid, claims from before boot).

## Done when
- With the dev build holding a space, the packaged app's refusal names the dev build and its pid.
