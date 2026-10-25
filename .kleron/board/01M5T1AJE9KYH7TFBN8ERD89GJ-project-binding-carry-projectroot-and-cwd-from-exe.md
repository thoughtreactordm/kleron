---
taskId: 01M5T1AJE9KYH7TFBN8ERD89GJ
title: >-
  Project binding: carry projectRoot and cwd from ExecutionRequest to Kleron
  tool handlers
status: in-review
priority: high
labels:
  - familiar
  - architecture
workstream: WS31
workstreamId: WS31-5
effort: high
order: 23
created: '2026-10-25T17:21:54.631Z'
updated: '2026-10-25T17:39:25.031Z'
---
**Goal:** Build the binding seam that WS31-4 designed, so a session bound to project B reads and writes B's board, wiki, artifacts and bindings even while the window has project A open. No Familiar code yet: this ships on its own, and unbound sessions behave exactly as today. Spec: [[spec-familiar]] D16, §5.2, §14.4.

### Scope
- **Thread two roots** (`projectRoot` = the PM root that owns `.kleron/` and `chat.db`; `cwd` = the session's working directory) through:
  - `ExecutionRequest` (`src/shared/executors/executor.ts:113`). Add `projectRoot` as a typed field, not in `context`.
  - `LocalAgentExecutor.dispatch` (`:307`), then `AgentSessionStartOpts` / `StreamSessionStartOpts`.
  - Each brand's `issueSession` call: `ClaudeStreamSession.ts:212`, `adapters/perTurnCliSession.ts:142`, `adapters/kiro/session.ts:57` and `ipc/kleronMcpHandlers.ts:22`.
  - `IssueSessionOpts` (`KleronMcpService.ts:80`), then `McpSessionBinding`, then `KleronToolContext` (`kleron-tools/core.ts:38`) via `toolContext` (`:479`). For HTTP brands, `HttpSessionEntry` feeds `kleronCtx` (`adapters/http-agentic/session.ts:589`).
- **One resolver:** add `toolRoot(ctx) = ctx.projectRoot ?? getCurrentProjectPath()` in `core.ts`. Replace `kanban.ts:82, 98, 637, 695`, `chat.ts:218` and `conversation.ts:52`. `resolveBoundTaskId`, `boundCard` and `nudgeBlocks` take the context, not a bare `conversationId` (update the callers at `KleronMcpService.ts:472` and `kleron-tools/index.ts:173`).
- **Per-project service instances:** add `kanbanFor(ctx)`, `wikiFor(ctx)`, `workstreamsFor(ctx)` and `artifactsFor(ctx)`. Each returns the singleton when the session is unbound, and `new XService(() => root)` when it's bound (precedent: `workspace.ts:164`).
  - **Never re-point a singleton.** `WikiService`'s link-index cache (`:67`) isn't keyed by root. A bound instance is built per call, or invalidates itself after its own writes.
- **Delegates:** `kleron_delegate` (`delegate.ts:116`) passes `cwd` and the root into `delegateJobService.start`, so `services/delegate/index.ts:405` (confinement) and `:687` (route-log `projectId`) use them.
- **TaskWorktreeService:** `handleWorktreeMerged` (`:189`), `mergeCommitMessageFor` (`:219`) and `handleWorktreeDiscarded` (`:242`) take `projectPath` as a parameter. Update the git IPC callers.
- **Bug fix:** `TaskWorktreeService.emitChanged` (`:46`) must not broadcast a binding list for a project that isn't the open PM root. Today a bound `assign_to_me` would replace the window's bindings.
- **Familiar tool profile:** add `familiar?: boolean` and `personal?: boolean` to `KleronToolGateInput` (`gate.ts:15`).
  - `familiar` turns off preview, `open_card`, `open_doc`, the artifact reveal, `open_project`, `create_project`, `change_settings` and `workspace_info`.
  - `personal` also turns off kanban, wiki, workstreams, artifacts and `chat_search`.
- **Steer:** `ClaudeStreamSession.ts:245` skips `getWorkspaceSteer()` when a root is bound.

### Out of scope
- Familiar's host, RunEngine and gate. This card only provides the seam they'll use.

### Verify
Vitest with `vi.mock('electron')` (pattern: `kleron-tools/__tests__/modeGating.test.ts`), using temp projects A and B, each with `.kleron/` initialized, and `setSingleFolderWorkspace(A)`:
1. `kanbanCreateCard`, `kanbanMoveCard` and `taskInReview` with `ctx.projectRoot = B`: the card lands under B, and A's board is unchanged.
2. `wikiCreate` then `wikiSearch` with B bound: the doc is in B, and the singleton still resolves A only.
3. `assign_to_me` with B bound: the binding is in B's `chat.db`, and nothing is broadcast while A is open.
4. `nudgeBlocks` for a bound session reads the card from B.
5. `kleron_delegate` from a bound session starts its job with the session's `cwd`.
6. Gate profile: `familiar` and `personal` expose exactly the expected tools.
7. Unbound regression: with no `projectRoot`, every tool above resolves the open project.

Then run `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.
