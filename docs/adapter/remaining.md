# Runtime Adapter — Execution Status & Next-Phase Instructions

> Companion to [orchestration.md](./orchestration.md) (the approved plan).
> Living spec with execution findings: [docs/0.9/runtime-adapter.md](../0.9/runtime-adapter.md).
> Last updated: 2026-06-10 (end of Phase 3 — kanban store complete; board panel is a later 0.9 phase).

---

## Phase 1 — `0.9/p1-adapter-mcp-core` ✅ COMPLETE (pending final user GUI pass)

Branch: `0.9/p1-adapter-mcp-core` (9 commits, not yet merged to `main`).

### What was built

| Area | Files | Notes |
|---|---|---|
| Adapter template | `src/shared/adapters/` (types, claude, codex, cursor, ollama, pi, index, markerGrammar, planPrompt) | `KleronAgentAdapter` descriptors per brand; `getAdapter(brand)`; marker grammar typed spec only |
| MCP server | `src/main/services/KleronMcpService.ts` | Streamable-HTTP on 127.0.0.1, lazy-start, random port, token-scoped `/mcp/:sessionToken`, stateless per-request server+transport, `requestTimeout=0` |
| Blocking broker | `src/main/services/KleronMcpInteractionBroker.ts` (+ tests) | Pending map keyed by `kleron-mcp:*` requestIds; timeout from settings; cancel by conversation/token |
| Parity tools | (in KleronMcpService) | `kleron_ask_user` (blocking → AskUserQuestion card), `kleron_task_create/update` (→ checklist), `kleron_report_progress`. Synthetic StreamEvents over `broadcast('parser:event')` — zero new UI components |
| Injection | `ClaudeStreamSession.ts` (stream, argv), `useKickoff.ts` (one-shot, shell), `useAgentConfig.ts` (`adapterOf`), terminal store/manager (env passthrough, revoke-on-exit) | Ephemeral per-spawn; Claude temp `--mcp-config` file for shell-quoted spawns; nothing persisted to CLI configs |
| Response routing | `claudeStreamIpc.ts` | `respondToPermission` branches `kleron-mcp:*` requestIds → broker; renderer untouched |
| Settings + palette | `src/shared/settings/*`, `SettingsRuntimeAdapter.vue`, `SettingsContent.vue`, `commands.ts`, `useAgentCommands.ts`, `useSettingsSearch.ts` | `agents.mcp.enabled` / `interactionTimeoutMinutes` / `strictClaudeConfig` live on a dedicated **Runtime Adapter** settings page (split out of the old "AI / Local Models" page, now renamed "Ollama"); palette: "Show Kleron Bridge Status" / "Restart Kleron Bridge" / "Settings: Open Runtime Adapter" |
| IPC + preload | `kleronMcpHandlers.ts`, `preload/index.ts` + `index.d.ts` | `kleronMcp:issueSession/bindTerminal/revokeByConversation/status/restart` + `onKleronMcpInteractionCancelled` |

### Hard-won findings (do not relearn these)

1. **Codex sandbox blocks MCP tool calls.** Under `--full-auto` (workspace-write), codex
   does `initialize`/`tools/list` but never sends `tools/call` — fails client-side as
   `"user cancelled MCP tool call"`. Only `approval_policy="never"` **+**
   `sandbox_mode="danger-full-access"` works; `network_access=true` and `trust_level`
   do NOT help. CLI flags beat later `-c` overrides, so codex `headlessFlags` now use
   `--dangerously-bypass-approvals-and-sandbox` (worktrees are the isolation model).
   A stdio proxy shim is the future path if sandboxed codex is ever wanted.
2. **Native interaction tools are transport-bound.** Claude's AskUserQuestion only flows
   on stream sessions; `issueSession` carries `transport: 'one-shot' | 'stream-session'`
   and `kleron_ask_user` registers for ALL one-shot spawns (Claude included). Claude
   stream sessions get no parity question tool — by design (native card is identical).
3. **Codex MCP timeouts**: default `tool_timeout_sec=60` would kill blocking questions;
   injection passes `tool_timeout_sec=14400`. Claude side: `MCP_TOOL_TIMEOUT` env (ms).
4. **Stateless MCP server is sufficient for codex + claude** (GET SSE optional; codex
   OAuth well-known probes 404 harmlessly).
5. **`-c` values are TOML** — string values need embedded quotes inside shell quotes.
6. Deferred: CapabilityService codex-version probe (0.137 verified native streamable-HTTP;
   `agents.mcp.enabled` is the escape hatch for older builds).

### Remaining P1 verification (user, GUI)

- Claude stream chat regression (bridge on / `agents.mcp.enabled` off)
- Codex: "use kleron_ask_user to ask my favorite color" → card renders, answer returns
- Codex: task tools drive the checklist
- Kill codex mid-question → card clears (interaction-cancelled broadcast)
- `~/.claude.json` / `~/.codex/config.toml` untouched
- Then: merge `0.9/p1-adapter-mcp-core` → `main`

---

## Phase 2 — `0.9/p2-plan-parity-codex-sessions` ✅ COMPLETE (pending user GUI pass)

Branch: `0.9/p2-plan-parity-codex-sessions` (5 commits, not yet merged to `main`).

**Goal:** plan-flow emulation for non-Claude brands, Codex multi-turn chat, tiered
permission gating with always-allow, preview-control tools.

### What was built

| Area | Files | Notes |
|---|---|---|
| Session facade | `AgentSessionService.ts` | Brand-keyed router presenting the ClaudeStreamSessionService surface + `brand`/`agentLabel` start opts. `claudeStream:*` IPC channels repointed to it as aliases (no renderer churn); Claude path delegates unchanged |
| Codex sessions | `src/main/adapters/codex/session.ts` | `CodexExecSession` — `codex exec --json … -` turn 1, `codex exec resume <threadId> …` after. No live process between turns; thread id captured from `thread.started` (also seeded from `resumeSessionId` for idle reattach). One MCP session reused per turn. Idle timer suspends while `broker.hasPendingFor`. Carries the P1 `--dangerously-bypass-approvals-and-sandbox` flag |
| Parser dual-lifecycle | `CodexParserService.ts` (+test), `StreamParserService.ts` | `transportMode` param; stream-session emits `turn:start`/`turn:end` per turn (never a per-turn `agent:complete`), one-shot unchanged. `todo_list` diffed into positional TaskCreate/TaskUpdate → free checklist parity |
| Plan parity tool | `KleronMcpService.ts` | `kleron_propose_plan` (blocking, ExitPlanMode-shaped synthetic event) registered for `planFlow: 'emulated'` stream sessions; approve ends planning turn, reject returns feedback for revision |
| Plan emulation | `Chat.vue` | Prepends `buildEmulatedPlanPrompt()` on plan-mode turns for emulated brands (gated `agents.planFlow.enabled`). Claude untouched |
| UI gates | `AgentSelectorBar.vue`, `chat.ts` | Permission-mode selector + cycle driven by `adapterOf(agent).capabilities.permissionModes` (Codex = Auto+Plan). `syncPermissionMode` skips the CLI control IPC for non-native brands. Claude bit-identical |
| Tiered gating | `chat.ts` (`ingestPermissionRequest`), `ChatPermissionPrompt.vue` | `agents.mcp.alwaysAllow` consulted alongside Auto mode; "Always allow" persists `kleron_*` tools per-tool instead of flipping the thread to Auto |
| Preview tools | `KleronMcpService.ts` | `kleron_preview_start/stop` (gated-blocking via broker) + `kleron_preview_status` (read) drive `PreviewSessionManager` against the open project |
| Settings + palette | `schema`/`defaults`/`metadata`/`types`, `SettingsRuntimeAdapter.vue`, `useSettingsSearch.ts`, `commands.ts`, `useAgentCommands.ts` | `chat.codexMultiTurn` (true), `agents.planFlow.enabled` (true), `agents.mcp.alwaysAllow` ([]); palette: toggle Codex multi-turn, clear always-allowed |

### Hard-won findings (do not relearn these)

1. **Codex resume grammar (verified codex-cli 0.137):** `codex exec resume [OPTIONS]
   [SESSION_ID] [PROMPT]` — `resume` is a subcommand of `exec`, options (`--json`,
   `-m`, `-c …`, `--dangerously-bypass-approvals-and-sandbox`) come BEFORE the
   positional SESSION_ID, then `-` reads the prompt from stdin. `--json` is accepted
   on both `exec` and `exec resume`.
2. **Plan discipline stays prompt-only.** Codex `--sandbox read-only` was NOT applied
   on plan turns: the P1 finding (workspace-write sandbox blocks the MCP client's
   localhost calls) extends to read-only — sandbox of any kind breaks the bridge, so
   the blocking `kleron_propose_plan` card is the only plan gate.
3. **Always-allow lives renderer-side.** Gated domain tools always emit the
   permission-request main-side; the renderer's `ingestPermissionRequest` auto-allows
   tools in `agents.mcp.alwaysAllow` (or Auto mode). One gating chokepoint.
4. **No new `window.api.on*` methods** were added (only extra `claudeStreamStart`
   opts), so `_harness.ts` needed no change.

### Remaining P2 verification (user, GUI — run from main checkout)

- 3-turn Codex chat retains context across turns (`codex exec resume`).
- Codex plan mode → no writes, plan card renders, reject → revision, approve →
  implements on the next turn.
- Gated preview tool (`kleron_preview_start`) prompts; "Always allow" persists and a
  second call runs without a card; palette "Clear Always-Allowed Agent Tools" resets it.
- Claude plan mode + Auto/Default bit-identical to P1.
- Then: merge `0.9/p2-plan-parity-codex-sessions` → `main`.

### Startup instructions (historical — as executed)

1. Merge P1 to `main` first, then `git checkout -b 0.9/p2-plan-parity-codex-sessions main`.
2. Read before coding: `orchestration.md` §Plan-flow emulation + §Codex multi-turn;
   `docs/0.9/runtime-adapter.md` §findings; `ClaudeStreamSession.ts` (the surface the
   facade must mirror); `CodexParserService.ts` (`todo_list` handling ~line 310,
   `finalize()`); `AgentSelectorBar.vue` (~303 effort gate, ~356 `showPermissionMode`);
   `chat.ts` `syncPermissionMode` (~439) and the plan-approval path (`planHandledLive`).
3. Build order (each step independently verifiable):
   a. `AgentSessionService` facade + `CodexExecSession` (`src/main/adapters/codex/session.ts`)
      — keep `claudeStream:*` IPC channels as aliases; stable `stream:<convId>` terminal id.
      Codex turn 1: `codex exec --json … -`, capture `thread_id` from `thread.started`;
      later turns `codex exec resume <threadId> …`. **Carry the P1 flag fix**: argv must
      use `--dangerously-bypass-approvals-and-sandbox`, never `--full-auto`.
   b. `CodexParserService`: `turn:start`/`turn:end` from `turn.started`/`turn.completed`;
      diff `todo_list` items into TaskCreate/TaskUpdate events. Watch the dual lifecycle —
      one-shot `finalize()` must not double-complete a stream-session turn.
   c. Register `kleron_propose_plan` in `KleronMcpService` (blocking, ExitPlanMode-shaped
      synthetic event — the schema mirror is already documented in orchestration.md).
   d. Plan emulation: prepend `buildEmulatedPlanPrompt()` (already in
      `src/shared/adapters/planPrompt.ts`) on plan-mode turns for `planFlow==='emulated'`;
      verify codex `--sandbox read-only` as optional hardening (it conflicts with the P1
      sandbox finding — test whether read-only sandbox also blocks MCP calls; if it does,
      plan discipline stays prompt-only).
   e. UI gates: `AgentSelectorBar` → `adapterOf(agent).capabilities.permissionModes`;
      `syncPermissionMode` brand branch. **Claude behavior must stay bit-identical.**
   f. Tiered gating: `agents.mcp.alwaysAllow` (string[]) consulted in
      `ingestPermissionRequest`; preview tools (`kleron_preview_start/stop/status`)
      registered as gated-blocking, handlers call the existing preview IPC services.
4. Settings (`chat.codexMultiTurn`, `agents.planFlow.enabled`, `agents.mcp.alwaysAllow`)
   + palette entries ship in-phase (standing policy). Remember `useSettingsSearch.ts`
   registry — its test fails on unregistered `vis()` ids.
5. Gate: `npm run lint && npm run typecheck && npm run test:run` + P2 manual script in
   orchestration.md §Verification.

### Known traps
- The interaction broker suspends nothing automatically: `CodexExecSession` must not
  treat a turn-process as hung while `kleronMcpInteractionBroker.hasPendingFor(convId)`.
- `_harness.ts` (renderer store tests) needs any new `window.api.on*` method mocked.
- Test files are formatted by a PostToolUse hook — re-read after writes before editing.

---

## Phase 3 — `0.9/p3-kleron-kanban-store` ✅ COMPLETE (pending user GUI pass)

Branch: `0.9/p3-kleron-kanban-store` (5 commits, branched from `main` after P2 merged).

**Goal:** `.kleron/` kanban data layer (git-tracked frontmatter-markdown, Obsidian-compatible),
IPC surface, gated `kleron_kanban_*` MCP tools. No board panel UI (later 0.9 phase).

### What was built

| Area | Files | Notes |
|---|---|---|
| Shared types | `src/shared/kanban.ts` | `KanbanBoard`/`KanbanColumn`/`KanbanCard` + create/update shapes, default columns (backlog/todo/in-progress/done), `KANBAN_CHANGED_CHANNEL`. Deps: `gray-matter` (frontmatter), `ulid` (taskId) — both CJS-safe, smoke-built |
| Service | `KanbanService.ts` (+21 tests) | init/getBoard/listCards/getCard/create/update/move/delete. Resolver-injected project root (default `getCurrentProjectPath`), atomic tmp+rename writes, unknown frontmatter keys preserved (`card.extra`), ULID-prefixed filenames (`<taskId>-<slug>.md`), title-change → file rename. Electron-free (unit-testable) |
| Watcher | `KanbanWatcher.ts` | chokidar on `.kleron/`, debounced `broadcast('kanban:changed')`; ignores `.*.tmp` atomic temps. Singleton, re-pointed on project switch |
| IPC + preload | `kanbanHandlers.ts`, `projectHandlers.ts`, `main/index.ts`, `preload/index.ts` + `.d.ts` | `kanban:*` channels (CRUD + `openBoardFolder`), `onKanbanChanged`. Watcher re-armed on `project:setPath`/`dialog:openFolder`/startup reopen; `maybeAutoInitKanban()` lazily inits when `kanban.autoInitBoard` |
| MCP tools | `KleronMcpService.ts` | `kleron_kanban_get_board/list_cards/get_card` (reads, auto-allowed) + `create/update/move/delete_card` (writes via `gateOr`→`gatedApproval`). Gated behind `kanban.enabled`. Mirrors `registerPreviewTools` |
| Settings + palette | `schema`/`defaults`/`metadata`/`types`, `SettingsProjectManagement.vue`, `SettingsContent.vue`, `useSettingsSearch.ts`, `settingsNavigation.ts`, `commands.ts`, `shortcuts.ts`, `usePanelCommands.ts`, `useKanbanCommands.ts`, `App.vue` | New **Project Management** settings page (`kanban.enabled` true, `kanban.autoInitBoard` false). New `Kanban` palette category: Initialize Board, New Card (`kanban.newCard`, bindable/unbound), Open Board Folder; + Settings: Open Project Management |

### Hard-won findings (do not relearn these)

1. **Auto-init is two-tier.** `kanban.autoInitBoard` only governs init **at project-open
   time** (`maybeAutoInitKanban`). A `kleron_kanban_create_card` write **always** lazily
   inits the board (`ensureInitialized`) regardless of that setting — explicit write intent
   beats the open-time toggle. (User decision, P3 kickoff.)
2. **taskId is ULID, not UUID.** Chosen for lexicographic/time sortability (clean git-sorted
   filenames + a stable fallback ordering) and the future `RunAnchor {type:'task'}` anchor.
   Crockford-base32 regex `^[0-9A-HJKMNP-TV-Z]{26}$` if you ever need to validate one.
3. **Service stays Electron-free.** Watcher + `broadcast` live in `KanbanWatcher.ts`, not
   `KanbanService`, so the service unit-tests in the node vitest env without stubbing electron
   (the project's vitest has no electron alias). Same split reason as the broker tests.
4. **Atomic temps must dodge the watcher.** `atomicWrite` names temps `.<file>.<pid>.<ulid>.tmp`;
   `KanbanWatcher`'s `ignored: /\.[^/\\]+\.tmp$/` keeps them from firing spurious `kanban:changed`.
5. **Foreign frontmatter round-trips.** Parse splits known keys from `extra`; `serializeCard`
   re-emits known keys in a fixed order (clean diffs) then appends `extra`. `priority: none`
   is omitted. Verified by an "Obsidian adds aliases/cssclass" test.
6. **Settings group is decoupled from the page id.** `SettingsGroup` union got
   `'projectManagement'` (metadata `group`), `SettingsSectionId` + `SettingsContent.sections`
   got the same id, and `useSettingsSearch` got `SECTION_LABELS` + registry rows — all four
   are required or the search test / page nav breaks.
7. **No renderer store consumes kanban yet**, so `_harness.ts` needed no `onKanbanChanged`
   mock (the api mock is a partial cast, not type-checked against the full `window.api`).

### Remaining P3 verification (user, GUI — run from main checkout)

- Agent (Codex/Claude) creates + moves a card via gated prompts; "Always allow" persists per-tool.
- External (Obsidian) edit to a card fires `kanban:changed` (and a `git pull` likewise).
- Foreign frontmatter keys survive an agent update; `taskId` stays stable; board diffs cleanly in git.
- Palette: Initialize Board, New Card, Open Board Folder, Settings: Open Project Management.
- `kanban.autoInitBoard` on → opening a board-less project creates `.kleron/board.json`.
- Then: merge `0.9/p3-kleron-kanban-store` → `main`.

### Current state (read first — you are a fresh session)

- **P1** (`0.9/p1-adapter-mcp-core`) is **merged to `main`**: adapter descriptors,
  the internal MCP server (`KleronMcpService`), the blocking `KleronMcpInteractionBroker`,
  per-spawn injection, the parity tools (`kleron_ask_user`, `kleron_task_*`,
  `kleron_report_progress`), and the Runtime Adapter settings page.
- **P2** (`0.9/p2-plan-parity-codex-sessions`) is **complete on its branch** (6 commits,
  **not yet merged**): Codex multi-turn, plan emulation, tiered always-allow gating, and
  the **gated domain-tool pattern you will copy for kanban** — see "Reuse from P2" below.
- The board *panel* UI is explicitly **out of scope** here (a later 0.9 phase renders the
  same `.kleron/` store).

### Startup instructions

1. **Branch.** If P2 has merged to `main`, branch from it: `git checkout -b
   0.9/p3-kleron-kanban-store main`. If P2 is **not** merged yet, branch from the P2 tip
   instead (`git checkout -b 0.9/p3-kleron-kanban-store 0.9/p2-plan-parity-codex-sessions`)
   so you inherit the gating machinery — and note in your first commit that P3 stacks on P2.
2. **Read before coding:** orchestration.md §Kanban store; `docs/0.9/agents-conversations-unification.md`
   (B1 — the `RunAnchor {type:'task'}` contract the `taskId` ULID must satisfy);
   `FileWatcherService.ts` + `projectHandlers.ts` (watcher re-point pattern);
   `gitHandlers.ts` (IPC handler idiom); and **the P2 reuse points** below.
3. **Reuse from P2 (do not reinvent):**
   - **Gated-blocking writes** — copy `KleronMcpService.gatedApproval(binding, toolName,
     toolInput, message)` (added in P2 for preview tools). It emits the permission-request,
     blocks on the broker, returns `{allowed, message}`. Kanban writes
     (`create/update/move/delete_card`) call it; reads (`get_board/list_cards/get_card`)
     skip it (auto-allowed). `registerPreviewTools` is your structural template —
     `registerKanbanTools` mirrors it.
   - **Always-allow** is already wired: `agents.mcp.alwaysAllow` (string[]) is consulted in
     the renderer's `ingestPermissionRequest`, and the permission card's "Always allow"
     persists any `kleron_*` tool per-tool. Your `kleron_kanban_*` tool names get this for
     free — no renderer changes needed.
   - **Project path** — resolve against `projectState.getCurrentProjectPath()` exactly like
     `KleronMcpService.previewSessionsForProject()` does. NEVER the agent cwd (worktree
     agents must not write boards into worktrees).
4. **Build order:**
   a. `src/shared/kanban.ts` types + `gray-matter` dep (CJS-safe — smoke-build after adding).
   b. `KanbanService.ts` + unit tests (init/CRUD/move/slug collisions/**unknown frontmatter
      keys preserved**/atomic tmp+rename). Paths via `getCurrentProjectPath()`.
   c. `kanbanHandlers.ts` IPC + preload bridge (`index.ts` + `index.d.ts`); chokidar watcher
      → `broadcast('kanban:changed')`, re-armed on project switch in `projectHandlers.ts`.
   d. `registerKanbanTools` in `KleronMcpService` — reads auto-allowed, writes via
      `gatedApproval`. Tool handlers call `KanbanService` directly in main.
5. **Settings** (`kanban.enabled` true, `kanban.autoInitBoard` false) wired into
   `schema`/`defaults`/`metadata`/`types`, a settings tab component, AND `useSettingsSearch.ts`
   (its test fails on any `vis()` id not in the registry — see P2's entries for the pattern).
   **Palette** (init board, new card, open board folder; new-card bindable, unbound default)
   in `commands.ts` + handler in a `use*Commands.ts`.
6. **Gate:** `npm run lint && npm run typecheck && npm run test:run` + P3 manual script in
   orchestration.md §Verification. Commit per logical unit (Conventional Commits). Watch the
   format PostToolUse hook on test files (re-read after writes). When done, update this file's
   Phase 3 section to ✅ with findings, like the P1/P2 sections above.

---

## Deferred backlog (post-P3, unscheduled)

- **Ollama adapter phase**: native tool-call loop for tool-capable models; implement
  `scanMarkers` (`src/main/adapters/markerFallbackParser.ts`) + answer-injection for
  tool-less models (grammar spec: `src/shared/adapters/markerGrammar.ts`).
- **Cursor / Pi MCP attachment**: verify each CLI's per-spawn MCP flags first
  (CLAUDE.md rule — never copy flags across brands).
- **Codex stdio proxy shim**: restores sandboxed codex with bridge access, if wanted.
- **Wiki tools** (`kleron_wiki_*`): deferred from v1 by decision; design with the 0.9
  wiki vertical.
- **Task-anchored runs**: activate `RunAnchor {type:'task'}` against kanban `taskId`s
  (agents-conversations-unification phase, B1 schema migration).
- **Flag consolidation**: fold `headlessFlags`/`streamInputFlags` into adapter
  descriptors (deliberately left scattered in v1 to minimize risk).
- **CapabilityService codex version probe** (deferred from P1).
