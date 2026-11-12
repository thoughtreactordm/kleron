---
taskId: 01M78R7DQTHEAS2R47T94CDE2C
title: Space registry and recents migration
status: todo
priority: high
labels:
  - p1
workstream: WS35
workstreamId: WS35-1
order: 62
created: '2026-11-12T20:47:12.632Z'
updated: '2026-11-12T20:47:12.632Z'
---
Spec: [[spec-hub]] (H4, Space registry, H16, H19).

Replace `recentProjects` / `recentWorkspaces` (`src/main/store/schema.ts`, capped at 10) with a persistent, uncapped space registry.

## Scope
- `SpaceEntry` type in `src/shared/` exactly as in the spec, including `pinned` and `pinOrder`. P1 creates only `location.type: 'local'`; keep the union so P4 doesn't reshape it.
- Stable `id` that survives rename and move. Never derive it from the path.
- Main-side registry service with typed IPC through preload: list, upsert on open, pin/unpin, reorder pins, rename, remove. Don't go through raw `storeGet`/`storeSet` from the renderer.
- Migrate the old lists on first run, keeping `lastOpened`. The migration is idempotent, and the old keys are left in place for one release.
- Every place that writes recents today (open project, open workspace, `kleron_open_project`, `kleron_create_project`) records into the registry instead.
- Derived runtime state (`live` / `inactive`) is computed, not stored. In P1 `live` = the current project.

## Done when
- Unit tests cover the migration (empty, both lists, duplicates across lists), pin ordering, and id stability across rename.
- Nothing reads the old recents keys.
- `npm run lint && npm run typecheck` pass.
