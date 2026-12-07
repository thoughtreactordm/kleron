---
taskId: 01M7WQWSSQ0QP3SGNPWXSJ6APH
title: Project-local widgets with workspace trust
status: done
priority: medium
labels:
  - p3
  - hardening
workstream: WS3
workstreamId: WS3-20
dependsOn:
  - 01M7WQWEER918JKY6JGAC1D4M0
branch: vivi/ws3-20-project-local-widgets-with-workspace
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/22'
order: 29
created: '2026-11-20T15:06:13.173Z'
updated: '2026-12-07T00:21:12.778Z'
---
Spec: [[spec-widget-sdk-inspectors]] (W4, §4.4 per-space). Security context: [[spec-security-hardening]] SEC-9.

Let a repo ship widgets for its own types in `.kleron/widgets/<id>/`, without cloning a repo ever running its code.

## Scope
- Discovery also scans `.kleron/widgets/` in each live space's PM root. Symlink confinement as for global widgets (`pathConfine.ts`).
- Trust: an untrusted project widget doesn't load. On first sight, a prompt shows the widget and its permissions (consent card copy). Approval pins a content hash of the widget folder. A changed hash disables it and asks again with the permission diff.
- Trust is stored locally, never in the repo.
- Main registry entries carry `{ spaceId, trustedHash }`; capability calls are rejected when the hash no longer matches.
- Lifecycle: one iframe per (widget, space). Unloaded when its space ends, frozen while hidden (follow the WS35-12 warm-grid rules).
- Global and project widgets with the same id: the project one is namespaced, not silently shadowed.

## Done when
- Unit tests: untrusted widgets never load, a hash change revokes trust, a symlink escape is refused.
- In the dev instance: clone a fixture repo with a widget → trust prompt; edit a file in the widget → re-prompt; close the space → iframe gone.
