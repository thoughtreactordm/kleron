---
taskId: 01M4XSYC0157149BTPXD2N75TZ
title: 'Workstream binding: external ref, archive/restore, tag-from-key, MCP fields'
status: backlog
priority: high
labels:
  - kanban
  - pm-linking
  - 0.27.0
workstream: WS30
workstreamId: WS30-9
dependsOn:
  - 01M4XSY2SQFA0DNTKZXJ24QH5R
effort: high
order: 164
created: '2026-10-14T18:14:10.687Z'
updated: '2026-10-14T18:14:10.687Z'
---
**Goal:** A workstream can bind to one external ticket and be archived. Spec: [[spec-kanban-upgrades]] decisions D5, D6, D7, §8 MCP surface.

### Scope
- `Workstream` (`src/shared/kanban.ts`) gains `external?: PmRef` and `archivedAt?: string`. `WorkstreamService` gets create/update support, plus `archive(tag)` / `restore(tag)`.
- **Check first (spec §10 risk):** confirm the tag validation accepts `PROJ-123`, and that nothing parses `workstreamId` by splitting on the first hyphen (`PROJ-123-3`). Fix any such parsing to use the known tag.
- **Tag from key (D6):** a `suggestTag(ref)` helper. Jira/Linear keys verbatim; GitHub `<repo>-<n>`; link-only → the normal allocator. Collision → suffix. **User override always wins.**
- Archived workstreams are hidden from the board's workstream filters and from Streams view by default. Cards keep their ids. Restore brings them back.
- MCP: `kleron_workstream_list` includes `external` + a compact snapshot (title, statusName, statusCategory, url, fetchedAt) and `archivedAt`. `kleron_workstream_create` accepts `externalUrl` (resolved via `PmService.resolve`, tag suggested from the key unless `tag` is given). `kleron_kanban_get_card` includes the parent workstream's external ref + snapshot (the full body is added by the agent-context card).

### Verify
- Create a bound workstream via MCP with a Jira-style URL → tag `PROJ-123`, cards are `PROJ-123-1…`.
- Override the tag at creation → the override is used.
- Archive → hidden from the board and Streams view; restore → back with the same card ids.
- Unit tests in `WorkstreamService.test.ts` for archive/restore, hyphenated tags and tag suggestion.
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
0.27.0. Push → in-review.
