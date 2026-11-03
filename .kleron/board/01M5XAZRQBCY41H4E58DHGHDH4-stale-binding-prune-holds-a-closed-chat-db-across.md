---
taskId: 01M5XAZRQBCY41H4E58DHGHDH4
title: Stale-binding prune holds a closed chat.db across a project switch and fails
status: in-review
priority: medium
labels:
  - bug
  - tasks
  - worktrees
  - sqlite
  - diagnostics
triageKind: bug
workstream: WS16
workstreamId: WS16-25
order: 0
created: '2026-10-27T00:08:29.672Z'
updated: '2026-11-03T22:13:51.306Z'
---
Found reading dev logs (2026-10-26). Distinct from `01M3JCJPB2ANNYR7C6CXNBSDEP`, which covers git errors on an unreadable repo.

### Symptoms
Around project opens, switches and reloads, main logs:

```
[TaskWorktreeService] prune on project open failed: TypeError: The database connection is not open
    at Database.prepare (better-sqlite3)
    at SqliteBindingStore.all
    at pruneBindings
    at pruneStaleBindings
```

The error is swallowed, so there is no toast. But that prune pass removes nothing, and a card can keep a worktree badge for a worktree deleted while the app was closed.

### Cause
`pruneStaleBindings` (`src/main/services/TaskWorktreeService.ts:293`) builds the store before its second await:

```ts
const removed = pruneBindings(storeFor(projectPath), [
  ...live.map((w) => w.id),
  ...(await familiarBranchIds(projectPath))
])
```

JavaScript evaluates arguments left to right. `storeFor()` captures the cached `Database` (`SqliteBindingStore` keeps it from construction), and then `git for-each-ref` runs. If `project:setPath` switches away during that wait, it calls `closeChatDatabase` synchronously (`src/main/ipc/projectHandlers.ts:122`). The store is left holding a closed handle, and `prepare` throws.

The renderer's `openProject` makes this easy to hit: it calls `projectSetPath(null)` and then `projectSetPath(next)` (`src/renderer/src/stores/app.ts:39-45`), and each non-null open starts another `void pruneStaleBindings(...)` (`projectHandlers.ts:161`, boot at `src/main/index.ts:335`).

There is a second hazard: if the close lands during the first await (`listWorktrees()`), the later `storeFor()` calls `getChatDatabase`, which reopens the database of a project that is no longer open.

### Fix
Finish both awaits first, check the project is still the current one, then create the store, with no await between creating it and using it:

```ts
const live = await listWorktrees()
const familiar = await familiarBranchIds(projectPath)
if (projectPath !== getCurrentProjectPath()) return
const removed = pruneBindings(storeFor(projectPath), [...live.map((w) => w.id), ...familiar])
```

Also check that `listWorktrees()` runs against `projectPath` and not just the active repo at call time (`WorktreeService.ts:156-158`).

### Acceptance
- [ ] Switching projects quickly (A → B → A) logs no `database connection is not open`.
- [ ] A prune that finishes after its project closed does not reopen that project's `chat.db`.
- [ ] Unit test: close the db during `familiarBranchIds` and check that the prune exits cleanly.
