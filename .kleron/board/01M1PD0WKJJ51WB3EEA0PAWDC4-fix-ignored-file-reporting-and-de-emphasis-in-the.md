---
taskId: 01M1PD0WKJJ51WB3EEA0PAWDC4
title: Fix ignored-file reporting and de-emphasis in the Explorer
status: in-review
priority: high
labels:
  - git
  - explorer
  - bug
workstream: WS19
workstreamId: WS19-1
order: 1
created: '2026-09-04T14:26:35.249Z'
updated: '2026-09-04T14:48:43.759Z'
---
Live defect: the Explorer's gitignore dimming has **never** worked.

`src/main/ipc/gitHandlers.ts:193` (`git:fileStatuses`) runs `git status --porcelain=v1` with no `--ignored` flag. Git only emits `!!` lines when that flag is present, so the `x === '!' && y === '!'` branch at `:209` is dead code, `status: 'ignored'` is never produced, and the `opacity-45` rule in `FileTreeNode.vue` has never fired.

## Work

- Add `--ignored` to the `git:fileStatuses` invocation. Its default *traditional* mode collapses a wholly-ignored directory to a single `!! node_modules/` entry rather than listing every file — cheap, and exactly the shape the folder-dimming rule wants.
- **Ignored lookup must become a prefix test.** `getFileStatus`/`getDirStatus` in `src/renderer/src/stores/git.ts:146-152` are exact `Map` key lookups against `toRelative()` output, which cannot match a file *inside* a collapsed entry. Carry a sorted array of ignored directory prefixes alongside the exact map; resolution is exact hit, else any prefix match.
- Ignored entries render dimmed **and italic** so they read as inert rather than merely faint.
- A wholly-ignored directory is dimmed at its own folder row, not just its contents.

Explicitly **not** in scope: dimming watcher-excluded-but-not-gitignored paths — considered and dropped.

## Verify

`node_modules` and other gitignored paths render visibly dimmed and italic; a wholly-ignored folder is dimmed before expansion. `npm run lint && npm run typecheck`.

Spec §5, §9 — `.kleron/wiki/spec-workspaces.md`
