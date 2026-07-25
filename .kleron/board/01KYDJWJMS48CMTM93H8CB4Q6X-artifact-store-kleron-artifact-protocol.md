---
taskId: 01KYDJWJMS48CMTM93H8CB4Q6X
title: 'Artifact store + kleron-artifact:// protocol'
status: in-progress
priority: high
labels:
  - artifacts
  - main
  - storage
  - protocol
workstream: WS14
workstreamId: WS14-1
effort: high
order: 0
created: '2026-07-25T21:28:50.072Z'
updated: '2026-07-25T21:41:41.776Z'
---
Foundation card. On-disk versioned artifact store plus a privileged custom scheme to serve it. Spec: [[spec-artifacts]] §4, §6.

**Layout**
```
.kleron/artifacts/
  <ulid>-<slug>/
    meta.json        { id, type, title, created, updated, versions[], network? }
    v1.html
    v2.html
```

### Scope
- `ArtifactStoreService` under `src/main/services/artifacts/`: `create` / `addVersion` / `list` / `get` / `readVersion`. ULID + slug ids (mirror the kanban id convention).
- **Content-signature idempotent writes** — `.kleron` is git-tracked; a no-op write that only bumps `updated` is churn. This is a known problem class in this repo, don't reintroduce it.
- Ingest semantics: given a caller-supplied source path, copy into the artifact dir as the next `vN.<ext>`. Passing an existing `id` appends a version, never overwrites.
- Register the privileged scheme via `protocol.registerSchemesAsPrivileged` **before app-ready** in `src/main/index.ts` (no custom protocol exists in the tree today — this is net-new), then `protocol.handle` mapping `kleron-artifact://<id>/<version>` → bytes + correct MIME.
- Path confinement: reject any resolve that escapes the artifacts root.
- IPC handlers + preload bridge for renderer reads (list/get/readVersion).

### Verify
- Unit tests: create→addVersion→readVersion round-trip; version increment; path-escape rejection; idempotent re-write produces no file mtime change.
- `kleron-artifact://` URL resolves in a `WebContentsView` with the right MIME.
- Re-run an unchanged write → `git status` clean.
- `npm run lint && npm run typecheck`.

### Lifecycle
Blocks every other WS14 card. Push → in-review.
