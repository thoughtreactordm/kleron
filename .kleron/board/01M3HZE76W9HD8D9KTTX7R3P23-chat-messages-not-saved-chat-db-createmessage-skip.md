---
taskId: 01M3HZE76W9HD8D9KTTX7R3P23
title: >-
  Chat messages not saved: "[chat-db] createMessage skipped — conversation
  missing"
status: in-review
priority: medium
labels:
  - bug
  - chat
  - persistence
  - production-only
triageKind: bug
order: 1
created: '2026-09-27T17:43:37.948Z'
updated: '2026-11-03T22:35:16.184Z'
---
Found in prod-build QA (B0 main 0.23.2, 2026-09-27). Original symptom: main logged `[chat-db] createMessage skipped — conversation missing: 56a86056-…` after each user turn and each result, so that conversation's messages were not saved.

### Root cause (validated 2026-11-03 on `0-27-1/pkm-and-evaluation`)
Each chat IPC picks its database **at call time** from the live PM root, not from the project the conversation belongs to:

- `chat:createConversation` and `chat:addMessage` both call `requireProject()`, which is `getProjectPath() ?? '<welcome-scratch>'` (`src/main/ipc/chatDbHandlers.ts:41-46`, `:73-76`). `conversations.cwd` is stored but never used to choose a database.
- The conversation row goes into whichever DB was current when it was created. If the PM root changes while the conversation is still alive in the renderer, later `createMessage` calls write into a **different** `chat.db`. The FK check then fails and the write is skipped (`ChatDatabase.ts:377-378`). There is only one caller of `createMessage` (renderer `persistMessage` → `chat:addMessage`), so this is the only path.

Three ways to reach it:
1. **Welcome chat, then the first project open (deterministic).** With no project open, the conversation is created in the `<welcome-scratch>` DB. `openProject` only runs `lifecycle.emitClose()` when a project is already open (`src/renderer/src/stores/app.ts:40-43`), so the welcome conversation and its stream stay live, and every later write goes to the new project's DB.
2. **PM-root change in a multi-root workspace (deterministic).** `workspace:setPmRoot` closes the old DB and re-points `getPmRoot()` (`src/main/ipc/projectHandlers.ts:253-257`). The renderer only calls `refresh()` (`src/renderer/src/stores/workspace.ts:134-137`); chat state is not torn down, so the open conversation's next message goes to the new root's DB.
3. **Persist still in flight during a real switch (race).** `completeAgentMessage` awaits the plan and diff enrichment before `persistMessage` (`chat.ts:~2097-2118`). If the project switches in between, the write lands in the scratch DB or the new project's DB.

Ruled out: a conversation row that is never inserted. `ensureConversation`/`createConversation` await the insert before returning the id. Main-process writers are also ruled out: Familiar, connectors and delegate never call `createMessage`.

### Decision (user, 2026-11-03)
**A welcome chat moves into the project you open next.** On the first project open from the welcome screen, the live welcome conversation is migrated (conversation row plus all its messages, and any related per-conversation rows) from the `<welcome-scratch>` DB into the new project's `chat.db`, then removed from scratch. The chat continues without interruption and stays in the new project's chat list. It is not torn down.

### Fix
- Pin each conversation to the project key it was created under. The renderer passes that key on `chat:addMessage` and the other per-conversation chat IPCs, and main opens that DB instead of the live `getPmRoot()`. Use the PM-root key, **not** `conversations.cwd`, which can be a worktree.
- Welcome → project: add a main-side migration (e.g. `chat:adoptScratchConversation(id, projectPath)`, a single transaction) that `openProject` calls when it runs from the welcome screen with a live welcome conversation. It then re-keys the renderer conversation's project to the new project, so later writes route to the new DB.
- PM-root change mid-conversation: keep writing to the conversation's own project DB (from the pin), or close it cleanly. Never write into the new root's DB.
- Drop late `persistMessage` calls whose project generation has changed, rather than writing them into whichever DB is current.
- Do **not** fix this by upserting a stub conversation into the current DB. That only silences the log and splits one thread across two files.
- Raise the skip log from `console.debug` to `console.warn` (`ChatDatabase.ts:378`) so it reaches `diagnostics.jsonl`. The earlier `fix/diagnostics-gaps` change never landed.

### Acceptance
- [ ] Start a chat on the welcome screen, open a project and keep chatting: the whole thread, including the pre-open messages, lives in the new project's DB and shows in its chat list, with no `createMessage skipped`.
- [ ] After that move, the welcome scratch DB no longer holds the conversation.
- [ ] Multi-root workspace: switch the PM root mid-conversation; the conversation keeps persisting to its own project's DB, or is cleanly closed.
- [ ] A persist that completes after its project closed does not write into another project's DB.
- [ ] `[chat-db]` skips are logged at warn level and reach `diagnostics.jsonl`.
- [ ] Unit tests: (1) create the conversation under project A, switch to B, add a message → it lands in A; (2) adopting a scratch conversation into a project moves its row and messages in one transaction.
