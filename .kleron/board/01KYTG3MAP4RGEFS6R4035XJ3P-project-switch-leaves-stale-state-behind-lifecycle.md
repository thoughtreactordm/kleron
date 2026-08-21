---
taskId: 01KYTG3MAP4RGEFS6R4035XJ3P
title: Project switch leaves stale state behind — lifecycle teardown audit
status: in-review
priority: high
labels:
  - renderer
  - stores
  - bug
  - lifecycle
workstream: WS16
workstreamId: WS16-7
effort: medium
order: 1
created: '2026-07-30T21:50:23.061Z'
updated: '2026-08-21T16:31:50.420Z'
---
**Agent:** _tbd_ (effort: medium) · open project B while A is open and pieces of A come along for the ride.

**Goal:** Opening a project from inside an open project produces the same state as opening it from a cold start. No store keeps data scoped to the previous project.

### Root cause (verified)
The mechanism exists and is correct; the coverage is partial.

- `useProjectLifecycle.ts` is a module-level registry: `onProjectClose(cb)` / `onProjectOpen(cb)`, drained sequentially by `emitClose()` / `emitOpen(project)`. `app.ts` `openProject()` calls `emitClose()` → `projectSetPath(null)` → `storeSet('activeProject', …)` → `emitOpen(project)`.
- **Registered today** (verified by grep): `worktrees.ts:150,154`, `terminal.ts:602`, `insightsFeed.ts:222`, `preview.ts:389`, `previewSessions.ts:225`, `agentRuns.ts:458,461`, `markdown.ts:91`, `chat.ts:1730,1733`, `usage.ts:133`, `taskBindings.ts:75,76`, `wiki.ts:384,388`, `code.ts`, `reviewStore.ts`, `backgroundTasks.ts`, `useSwarmDispatch.ts:271`.
- **Not registered** (verified zero hits): `contextCards.ts`, `kanban.ts`, `git.ts`, `professor.ts`, `layout.ts`, `spec.ts`, `insights.ts`, `widgets.ts`, `todoWidget.ts`, `capabilities.ts`.
- **The subtler half:** registration happens inside some stores' setup and at module scope in others. A store that has never been instantiated in this session has never registered, so its callback never runs — the teardown is only as good as the instantiation order. Check this, don't assume.

### Scope
- Go store by store through the unregistered list. For each: decide **project-scoped** (must reset) or **app-scoped** (must not), write the verdict as a one-line comment in the file, and register `onProjectClose` where it belongs. The comment is the deliverable as much as the code — it stops the next store from being added without the question being asked.
  - Likely project-scoped: `contextCards`, `kanban`, `git`, `spec`, `insights`, `todoWidget`, `professor` (project-scoped by `projectId` — see [[professor-global-store]], so it may need a re-scope rather than a clear).
  - Likely app-scoped: `capabilities`, `widgets`, `layout` (but see below).
- **`layout.ts` deserves its own decision.** Dockview layout persists to `localStorage` under a single `STORAGE_KEY` (`:209`). If that key is not project-qualified, project B inherits project A's panel arrangement including panels pointing at A's files. Either key it by project path (the palette already does this: `recentsKey(projectPath, mode)`) or reset on switch. Pick one deliberately.
- **The reported symptom — default terminal location.** `terminal.ts` *does* register close. Verify whether the leak is the store or the cwd resolution: `terminalSpawn({ cwd: opts.cwd })` takes cwd from the caller, so a caller holding a captured project root is the more likely culprit than the store. Trace the actual call path for a new default terminal before changing anything.
- Make the registry defensive: `emitClose()` awaits callbacks sequentially and **one throw kills the rest of the teardown** (`useProjectLifecycle.ts:51-55`). Wrap each callback so a failing store can't strand every store registered after it, and log which one failed.

### Verify
- Open project A, use it broadly (terminal, chat, kanban, wiki, git, editor tabs, context cards, preview). Open project B from the File menu. Then compare against B opened from a cold start — panel by panel. Every difference is a bug on this card.
- Specifically: new terminal opens in B's root; kanban shows B's board with no A cards; context card strip is empty; git panel shows B's branches; editor has no A files open.
- Make one store's close callback throw on purpose → the others still run and the failure is logged.
- `npm run lint && npm run typecheck` plus the store tests.

### Lifecycle / sign-off
Pairs with the multi-instance card but is independent of it — this one is about switching within one window. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws16/project-switch-teardown`. Push → in-review.
