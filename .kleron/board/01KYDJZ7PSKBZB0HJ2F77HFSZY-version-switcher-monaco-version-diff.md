---
taskId: 01KYDJZ7PSKBZB0HJ2F77HFSZY
title: Version switcher + Monaco version diff
status: in-review
priority: medium
labels:
  - artifacts
  - renderer
  - monaco
  - versioning
workstream: WS14
workstreamId: WS14-8
dependsOn:
  - 01KYDJY9F7WQGBEJ7XM0HVZZKY
effort: medium
order: 8
created: '2026-07-25T21:30:17.176Z'
updated: '2026-07-26T18:43:24.939Z'
---
Surface the version history that the on-disk `vN` layout already produces. Spec: [[spec-artifacts]] §4, §9.

Versioning was a draft open question ("keep history, or just replace?") — resolved as **history**, because the filesystem layout gives it for free.

### Scope
- Version switcher in the `ArtifactPanel.vue` header — "v3 of 3", dropdown to view any prior version. Viewing an older version is read-only; a new agent update always appends.
- "Compare versions" action → diff any two versions through **EditorPanel's existing Monaco diff mode**. Reuse it; do not build a second diff surface.
- "Open source in Editor" action — opens `vN.<ext>` as a normal editor tab, since artifacts are real files on disk.
- Panel header reflects the active version; switching back to latest is one click.

### Verify
- Agent updates the same `id` twice → v1/v2/v3 on disk, switcher lists all three.
- Selecting v1 renders v1; the artifact isn't mutated by viewing.
- Diff v1↔v3 opens Monaco diff with correct sides.
- "Open source in Editor" opens the right file and edits save back to disk.
- `npm run lint && npm run typecheck`.

### Lifecycle
Push → in-review.
