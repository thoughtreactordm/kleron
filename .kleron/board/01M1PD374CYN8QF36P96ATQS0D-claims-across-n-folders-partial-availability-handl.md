---
taskId: 01M1PD374CYN8QF36P96ATQS0D
title: Claims across N folders + partial-availability handling
status: in-review
priority: medium
labels:
  - workspace
  - main
workstream: WS19
workstreamId: WS19-9
dependsOn:
  - 01M1PD2Z2FD5VCNHHB97P7EYQG
order: 5
created: '2026-09-04T14:27:51.563Z'
updated: '2026-09-04T18:07:09.793Z'
---
Extend the instance-claim guarantee to every workspace root.

`ProjectClaimRegistry` already keys claims by path with a PID and a mkdir lock, so it needs **no structural change** — the workspace simply claims N paths instead of one. Every root now gets a file watcher, so today's "no two instances share watchers/SQLite/board writes" guarantee has to cover all of them.

## The actual work is partial failure

Opening a workspace whose second folder is claimed by another window **must open the workspace with that folder marked unavailable — not refuse the whole thing.** One stale claim making a workspace unopenable is the failure mode to design against.

- `workspace:open` returns an `unavailable: string[]` so the UI can explain it once.
- `workspace:addFolder` returns `{ ok: false, reason: 'claimed' }` and surfaces the existing "open in another Kleron window" toast.
- An unavailable folder renders as a disabled root (Explorer state built in WS19-11).
- Release claims for all roots on workspace close and on quit.

## Verify

Two windows, overlapping workspaces: the second opens with the contested root disabled and a single explanatory toast. Killing the first window's process frees the claim on next probe (the existing stale-PID path). `npm run lint && npm run typecheck`.

Spec §3, §10 — `.kleron/wiki/spec-workspaces.md`
