# Kleron Runtime Adapter — Spec & Implementation Plan

> Approved plan for the runtime-adapter effort (2026-06-09). Execution status and
> next-phase startup instructions live in [remaining.md](./remaining.md). The living
> phase spec (incl. findings discovered during execution) is
> [docs/0.9/runtime-adapter.md](../0.9/runtime-adapter.md).

## Context

Kleron orchestrates multiple LLM CLI agents (Claude, Codex, Cursor, Pi, Ollama), but the experience is uneven: Claude gets plan cards, AskUserQuestion prompts, and task checklists via its harness; other agents are passive text streams that cannot interact with the user mid-turn or touch app state. The **Kleron Runtime Adapter** closes this gap two ways:

1. **Parity** — non-Claude agents gain the same interactive UX (questions, plan approval, task checklists) via Kleron-provided tools, normalized into the existing UI.
2. **Wielding Kleron** — any agent can invoke Kleron's flows (kanban management, preview control) through an internal MCP server. This is the foundation for the 0.9 PM vertical, where agents are first-class citizens of the project-management layer.

It also formalizes a **per-brand adapter template** so future agent integrations implement one interface instead of scattering logic across the codebase.

## Decision record (locked via Q&A)

| Topic | Decision |
|---|---|
| Transport | Hybrid: internal MCP server (primary) + text-marker fallback grammar (typed spec in v1, implementation deferred to Ollama phase) |
| Parity model | Normalize at the edge — Claude keeps native tools (ExitPlanMode/AskUserQuestion/Task*); other brands get `kleron_*` MCP equivalents; both produce identical StreamEvents/ChatMessageParts |
| MCP attachment | Ephemeral per-spawn: Claude `--mcp-config` (inline JSON / temp file), Codex `-c mcp_servers.kleron.*` overrides. Nothing persisted to user/project agent configs. Per-conversation token for correlation |
| Permissions | Tiered: interaction tools (ask_user, propose_plan, tasks, progress) auto-allowed; state-mutating tools (kanban writes, preview) gated via existing ChatPermissionPrompt + always-allow setting |
| PM data layer | Built now: `.kleron/` in project repo — kanban cards as frontmatter-markdown (Obsidian-compatible, git-tracked). Cards carry stable ULID `taskId`, anchor-ready for future `RunAnchor {type:'task'}` (no run wiring now). Wiki tools deferred; kanban CRUD/move + read/query only |
| Plan mode | Generalized to all brands: adapters declaring `planFlow: 'emulated'` get prompt-injected plan discipline + blocking `kleron_propose_plan` tool |
| Codex multi-turn | In scope — `codex exec resume <threadId>` wired into chat turns |
| Structure | Formal `KleronAgentAdapter` interface, one module per brand (the template) |
| v1 brands | Claude + Codex fully; Ollama/Cursor/Pi descriptor/template only |
| Phasing | P1 MCP core → P2 plan parity + Codex sessions → P3 kanban store. Branches `0.9/p1..p3-*` |
| Tool surface v1 | Parity/interaction tools + kanban + preview start/stop/status (no general UI-driving, no git/terminal tools — agents have those natively) |

## Architecture

### Adapter modules
- **`src/shared/adapters/`** (pure TS, both processes): `types.ts` (`KleronAgentAdapter`, `AdapterCapabilities`, `McpInjectionRecipe`, `KleronMcpEndpoint`), per-brand descriptors (`claude.ts`, `codex.ts`, `cursor.ts`, `ollama.ts`, `pi.ts`), `index.ts` (`getAdapter(brand)`), `markerGrammar.ts`, `planPrompt.ts`.
- **`src/main/adapters/`** (runtime): brand session implementations, marker parser stub.
- Key capability fields: `nativeInteractionTools`, `mcp: 'streamable-http'|'stdio'|'none'`, `planFlow: 'native'|'emulated'|'none'`, `multiTurn: 'stream-session'|'resume-exec'|'prompt-replay'|'none'`, `permissionModes: PermissionMode[]`, `taskSource: 'native-task-tools'|'todo-list'|'mcp'|'none'`, `usesMarkerFallback`.
- Renderer: `AgentConfig` (src/renderer/src/types/agent.ts) gains optional `adapter` field; `useAgentConfig.ts` gains `adapterOf(agent)`. **Additive** — existing `headlessFlags`/`streamInputFlags` stay put in v1 (lowest-risk slice; flag consolidation is later cleanup).

### Internal MCP server (main process)
- `@modelcontextprotocol/sdk` (^1.12, + zod peer), `StreamableHTTPServerTransport` over Node `http` on `127.0.0.1`, random port, lazy-start. **Smoke-build immediately after adding the dep** (ESM-in-main-bundle risk).
- `src/main/services/KleronMcpService.ts` — routing `POST/GET/DELETE /mcp/:sessionToken`, one server+transport per session token; 401 unknown tokens; also accepts matching `Authorization: Bearer` (Codex path).
- Session registry: `issueSession({conversationId, brand}) → KleronMcpEndpoint`, `bindTerminal(token, terminalId)` (one-shot tab ids arrive late — buffer synthetic events until bound), `revokeByConversation()` on process exit/interrupt.
- `src/main/services/KleronMcpInteractionBroker.ts` — pending-interaction map for blocking tools; timeout from settings (default 30 min) → error tool result; cancellation on revoke.
- IPC: `src/main/ipc/kleronMcpHandlers.ts` (`kleronMcp:issueSession/bindTerminal/status`) + preload bridge.

### Synthetic-StreamEvent normalization (the core trick)
MCP parity tools emit events shaped exactly like Claude's native ones via `broadcast('parser:event', [...])` (`src/main/services/windowBroadcast.ts`), so **existing UI renders unchanged**:

| MCP tool | Synthetic event | Existing UI path |
|---|---|---|
| `kleron_ask_user` | `agent:permission-request`, toolName `AskUserQuestion` | ChatPermissionPrompt questionnaire; answer resolves the blocked MCP call (result = answers JSON) |
| `kleron_propose_plan` | `agent:permission-request`, toolName `ExitPlanMode`, `{plan}` | Plan card approve/reject; rejection feedback returned as tool result for revision |
| `kleron_task_create/update` | `agent:tool-use`, toolName `TaskCreate`/`TaskUpdate` | `stdoutParser.ts` Task* branch → checklist. Broker mirrors chat-store sequential id convention, returns `{taskId}` |
| `kleron_report_progress` | `agent:reasoning` | text part |
| gated domain tools | `agent:permission-request` with real tool name | generic allow/deny card + always-allow |

Tool input schemas mirror Claude's native shapes verbatim (read `ChatPermissionPrompt.vue` field destructuring before writing the zod schemas). Claude registers **no parity tools** on stream sessions (avoids duplicate mechanisms) — only `kleron_report_progress` + domain tools. *(P1 execution refinement: one-shot spawns — Claude included — DO get `kleron_ask_user`, since native interaction tools only flow over the stream-session control protocol.)*

**Response routing — zero renderer change**: renderer already calls `claudeStreamRespondToPermission` for every card. In `src/main/ipc/claudeStreamIpc.ts` handler, branch on `requestId.startsWith('kleron-mcp:')` → broker; else delegate to `claudeStreamSessionService` as today.

### Ephemeral injection
- **Claude stream session** (`ClaudeStreamSession.start()`, argv array): `--mcp-config '{"mcpServers":{"kleron":{"type":"http","url":...}}}'`; `--strict-mcp-config` behind a setting (default off — would strip user's own servers). One-shot/PTY path: temp-file form under `userData/mcp/` (shell-quoting safety), path returned from `issueSession`.
- **Codex**: `-c mcp_servers.kleron.url="..."` `-c mcp_servers.kleron.bearer_token_env_var="KLERON_MCP_TOKEN"` + env. **Verify on installed CLI first** (TOML quoting; older builds need `experimental_use_rmcp_client=true` — version-probe in `CapabilityService.ts` and gate injection).
- `useKickoff.ts`: when `adapterOf(agent).mcpInjection.kind !== 'none'` && enabled, issue endpoint, append args, bind terminal after `openTab`.

### Plan-flow emulation
- `src/shared/adapters/planPrompt.ts`: `<kleron_plan_mode>` block — read-only rules, "call `kleron_propose_plan` when ready, revise on rejection, don't implement this turn". Prepended to outgoing prompt when mode=plan and `planFlow==='emulated'`. Optional hardening (verify): Codex `--sandbox read-only` on plan turns.
- `AgentSelectorBar.vue`: replace `brand === 'claude'` gates (~line 303, 356) with `adapterOf(agent).capabilities.permissionModes` checks; Codex offers Auto+Plan. **Claude behavior must remain bit-identical.**
- `chatStore.syncPermissionMode` (~chat.ts:439): brand branch — claude → CLI `set_permission_mode` as today; emulated → store-only, read at next sendUser.

### Codex multi-turn — brand-agnostic `AgentSessionService`
- New `src/main/services/AgentSessionService.ts` facade keyed by conversationId, exposing the existing ClaudeStreamSessionService surface + `brand` in start opts; routes to per-brand implementations from `src/main/adapters/index.ts`. Claude impl = existing service untouched internally.
- `src/main/adapters/codex/session.ts` (`CodexExecSession`): parser attached once at `stream:<convId>` (stable terminal id across re-spawns); turn 1 spawns `codex exec --json ... -`, captures `thread_id` from `thread.started`; later turns `codex exec resume <threadId> ...`. No live process between turns (thread_id persisted like `claudeSessionId`). Suspend exit-cancellation while a blocking interaction is pending.
- IPC: new `agentSessionIpc.ts`; keep `claudeStream:*` channels as aliases delegating to the facade (no renderer churn).
- `CodexParserService.ts`: emit `turn:start`/`turn:end` from `turn.started`/`turn.completed` (multi-turn message completion); map native `todo_list` items to diffed `TaskCreate`/`TaskUpdate` events — free checklist parity without MCP. Careful: keep one-shot `finalize()` path working (double-completion risk).

### Kanban store (`.kleron/`)
- `<project>/.kleron/board.json` (`{version, columns:[{id,title,order,wipLimit?}]}`, defaults backlog/todo/in-progress/done) + `board/<taskId>-<slug>.md` cards.
- Card frontmatter: `taskId` (ULID, the future RunAnchor id), `title`, `status` (column id), `priority`, `labels`, `created`/`updated`, `order` + markdown body. Parse with `gray-matter`; **preserve unknown frontmatter keys** (Obsidian users).
- `src/shared/kanban.ts` types; `src/main/services/KanbanService.ts` (init/getBoard/listCards/getCard/create/update/move/delete; atomic tmp+rename writes; **resolve against project root, not agent cwd** — worktree agents must not write boards into worktrees); chokidar watcher → `broadcast('kanban:changed')`, re-pointed on project switch in `projectHandlers.ts`.
- `src/main/ipc/kanbanHandlers.ts` + preload. MCP tools: reads auto-allowed (`get_board/list_cards/get_card`), writes gated (`create/update/move/delete_card`) — tool handlers call KanbanService directly in main. No board panel UI in this scope (0.9 panel phase renders the same store).

### Marker fallback (spec only)
`src/shared/adapters/markerGrammar.ts`: `⟦KLERON:<verb> <one-line JSON>⟧` (ASCII alias `[[KLERON:...]]`), verbs ask_user/propose_plan/task_create/task_update/progress, payloads typed to mirror MCP tool schemas (single source of truth); fence-aware scan-state types. `src/main/adapters/markerFallbackParser.ts` throws "ships with Ollama adapter phase". Answer-back: synthetic user message `⟦KLERON:result {...}⟧` (documented, not implemented).

## Phases

### Phase 1 — `0.9/p1-adapter-mcp-core`
Adapter interface + descriptors, MCP server + broker + injection, ask_user/tasks/progress tools.
- **Create**: `src/shared/adapters/*` (9 files), `src/main/adapters/{index,markerFallbackParser}.ts`, `src/main/services/{KleronMcpService,KleronMcpInteractionBroker}.ts`, `src/main/ipc/kleronMcpHandlers.ts`, broker/descriptor tests.
- **Modify**: `package.json` (+sdk, zod), `src/main/index.ts` (wiring, quit hook), `claudeStreamIpc.ts` (broker branch), `ClaudeStreamSession.ts` (--mcp-config + revoke), `CapabilityService.ts` (codex MCP probe), `useKickoff.ts`, `useAgentConfig.ts` + `types/agent.ts` (adapter field), preload `index.ts`/`index.d.ts`, `src/shared/settings/{schema,defaults,metadata,types}.ts`, settings tab component (shipped as a dedicated "Runtime Adapter" page — `SettingsRuntimeAdapter.vue` — rather than a section on the AI page), `src/shared/commands.ts` + `useCommandRegistry.ts`.
- **Settings**: `agents.mcp.enabled` (true), `agents.mcp.interactionTimeoutMinutes` (30), `agents.mcp.strictClaudeConfig` (false). **Palette**: bridge status, restart bridge, open Runtime Adapter settings.

### Phase 2 — `0.9/p2-plan-parity-codex-sessions`
Plan emulation, Codex multi-turn, permission gating, preview tools.
- **Create**: `AgentSessionService.ts`, `agentSessionIpc.ts`, `src/main/adapters/codex/session.ts`, `src/main/adapters/claude/session.ts` (wrapper), preview tool registration.
- **Modify**: `claudeStreamIpc.ts` (alias→facade), `CodexParserService.ts` (turn events + todo_list mapping), `AgentSelectorBar.vue` (capability-driven gates), `stores/chat.ts` (syncPermissionMode branch, always-allow consult, mode/brand in opts), `Chat.vue` + `useKickoff.ts` (multi-turn condition via adapter), preload, settings, `commands.ts`.
- **Settings**: `chat.codexMultiTurn` (true), `agents.planFlow.enabled` (true), `agents.mcp.alwaysAllow` (string[]). **Palette**: toggle Codex multi-turn, clear always-allowed; existing permission-mode-cycle command becomes brand-aware.

### Phase 3 — `0.9/p3-kleron-kanban-store`
- **Create**: `src/shared/kanban.ts`, `KanbanService.ts` (+tests), `kanbanHandlers.ts`, kanban MCP tool registration.
- **Modify**: `package.json` (gray-matter), `src/main/index.ts`, `projectHandlers.ts` (watcher re-point), preload, settings, settings tab, `commands.ts`.
- **Settings**: `kanban.enabled` (true), `kanban.autoInitBoard` (false). **Palette**: init board, new card, open board folder (new-card bindable, unbound default).

## Top risks
1. **Codex `-c` override + `exec resume` syntax** — verify against installed CLI before building injection; gate via CapabilityService probe (CLAUDE.md: never copy flags across brands).
2. **`@modelcontextprotocol/sdk` ESM in electron-vite main bundle** — smoke-build right after adding.
3. **AgentSelectorBar/useKickoff/syncPermissionMode gate changes** — Claude path must stay regression-identical; adapter indirection is strictly additive.
4. **CodexParser dual-lifecycle** (one-shot finalize vs stream-session turn:end) — same class serves both.
5. **Synthetic-event bind race** for one-shot spawns — buffer until `bindTerminal`, 10s drop guard.

## Verification (per phase: `npm run lint && npm run typecheck && npm run test:run` + manual from main checkout)
- **P1**: Claude stream chat unaffected (injection on AND `agents.mcp.enabled=false`); Codex prompt "use kleron_ask_user to ask my favorite color" → questionnaire renders, answer reaches model; task tools drive checklist; kill codex mid-question → pending cancels cleanly; `~/.claude.json` / `~/.codex/config.toml` untouched.
- **P2**: 3-turn Codex chat retains context; Codex plan mode → no writes, plan card, reject→revision, approve→implements next turn; gated preview tool prompts, always-allow persists; Claude plan mode bit-identical.
- **P3**: agent creates+moves card via gated prompts; external (Obsidian) edit fires `kanban:changed`; foreign frontmatter keys preserved; `taskId` stable; board diffs cleanly in git.
