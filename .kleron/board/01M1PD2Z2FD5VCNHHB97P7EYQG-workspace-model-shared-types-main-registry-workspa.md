---
taskId: 01M1PD2Z2FD5VCNHHB97P7EYQG
title: 'Workspace model: shared types, main registry, workspace file'
status: in-progress
priority: high
labels:
  - workspace
  - main
  - architecture
workstream: WS19
workstreamId: WS19-8
effort: high
order: 0
created: '2026-09-04T14:27:43.310Z'
updated: '2026-09-04T17:09:25.451Z'
---
The foundation card. Replaces the single-root singleton with a workspace registry, without changing any behaviour a user can see.

## Shared types — `src/shared/workspace.ts` (new)

```ts
export interface WorkspaceFolder {
  id: string      // stable ULID — survives the folder moving on disk
  path: string    // absolute
  name: string    // defaults to basename, user-renamable
}

/** The active repo may be a workspace folder OR a transient worktree of one. */
export type ActiveRepo =
  | { kind: 'folder'; folderId: string }
  | { kind: 'worktree'; folderId: string; path: string; branch: string }

export interface Workspace {
  id: string
  name: string             // 'Untitled Workspace' until saved
  filePath: string | null  // .kleron-workspace.json once saved
  folders: WorkspaceFolder[]
  pmRootId: string         // folder owning .kleron/ + chat.db
  activeRepo: ActiveRepo
}
```

`ActiveRepo` is a union rather than a folder id **on purpose** — it is what lets a worktree become the active repo without mutating `folders`.

## Main registry — `src/main/services/projectState.ts`

Replace the module-level `currentProjectPath` with three accessors. Choosing the right one per call site *is* the refactor:

| Accessor | Replaces `getCurrentProjectPath()` for |
|---|---|
| `getPmRoot()` | `.kleron/` consumers — kanban, wiki, workstream, loop, artifacts, `chat.db`, `TaskWorktreeService` |
| `getActiveRepoPath()` | `getGit()` — every git IPC channel keeps its current signature |
| `getWorkspaceRoots()` | `FileWatcherService` and the path security boundary |

## ⚠ Security boundary

`assertWithinProject` → `assertWithinWorkspace`. This gates every `fs:writeFile` / delete / rename. It must accept a path under *any* workspace root. **This is the riskiest change in the workstream and wants its own review.** Add an explicit test that a path under *no* root still throws.

## Workspace file

`.kleron-workspace.json`, paths relative to the file so a saved workspace survives being cloned elsewhere:

```json
{
  "version": 1,
  "folders": [{ "path": "." }, { "path": "../shared-lib", "name": "Shared" }],
  "pmRoot": "."
}
```

## New IPC — `src/main/ipc/projectHandlers.ts`

`workspace:get` · `workspace:addFolder` · `workspace:removeFolder` (refuses the PM root) · `workspace:setActiveRepo` · `workspace:setPmRoot` · `workspace:saveAs` · `workspace:open`

`project:setPath` survives verbatim as the single-folder entry point — it now constructs an implicit one-folder workspace, so `kleron_open_project` and the welcome screen keep working with no migration. `project:getStartupProject`, `project:isClaimed`, `project:getClaimedByOthers`, `dialog:openFolder` unchanged.

Also add `workspace.restoreLast` (boolean, default `true`) to the settings schema and General tab.

**File-overlap caution:** touches `src/main/ipc/`, `src/shared/`, preload bridge and settings schema. Serialize against WS19-9/10/12/15.

## Verify

Opening a single folder behaves exactly as before. `fs:writeFile` succeeds under the root and throws for a path under none. `npm run lint && npm run typecheck`.

Spec §3 — `.kleron/wiki/spec-workspaces.md`
