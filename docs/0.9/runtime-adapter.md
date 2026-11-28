# Kleron Runtime Adapter — Spec

**Status:** active (Phase 1 in progress)
**Branches:** `0.9/p1-adapter-mcp-core` → `0.9/p2-plan-parity-codex-sessions` → `0.9/p3-kleron-kanban-store`

---

## Problem

Kleron orchestrates multiple LLM CLI agents (Claude, Codex, Cursor, Pi, Ollama), but the
experience is uneven: Claude gets plan cards, AskUserQuestion prompts, and task checklists
via its harness; other agents are passive text streams that cannot interact with the user
mid-turn or touch app state.

The **Runtime Adapter** closes this gap two ways:

1. **Parity** — non-Claude agents gain the same interactive UX (questions, plan approval,
   task checklists) via Kleron-provided tools, normalized into the existing UI.
2. **Wielding Kleron** — any agent can invoke Kleron's flows (kanban management, preview
   control) through an internal MCP server. Foundation for the 0.9 PM vertical.

It also formalizes a **per-brand adapter template** so future agent integrations implement
one interface instead of scattering logic across the codebase.

## Decision record (locked)

| Topic | Decision |
|---|---|
| Transport | Hybrid: internal MCP server (primary) + text-marker fallback grammar (typed spec in v1, impl deferred to Ollama phase) |
| Parity model | Normalize at the edge — Claude keeps native tools (ExitPlanMode/AskUserQuestion/Task*); other brands get `kleron_*` MCP equivalents; both produce identical StreamEvents/ChatMessageParts |
| MCP attachment | Ephemeral per-spawn: Claude `--mcp-config` (inline JSON / temp file), Codex `-c mcp_servers.kleron.*` overrides. Nothing persisted to user/project agent configs. Per-conversation token for correlation |
| Permissions | Tiered: interaction tools auto-allowed; state-mutating tools gated via existing ChatPermissionPrompt + always-allow setting |
| PM data layer | `.kleron/` in project repo — kanban cards as frontmatter-markdown (Obsidian-compatible, git-tracked). Stable ULID `taskId`, anchor-ready for future `RunAnchor {type:'task'}` (see agents-conversations-unification.md); no run wiring yet. Wiki tools deferred |
| Plan mode | Generalized: adapters declaring `planFlow: 'emulated'` get prompt-injected plan discipline + blocking `kleron_propose_plan` |
| Codex multi-turn | In scope — `codex exec resume <threadId>` wired into chat turns (Phase 2) |
| v1 brands | Claude + Codex fully; Ollama/Cursor/Pi descriptor/template only |
| Tool surface v1 | Parity/interaction tools + kanban + preview start/stop/status (no general UI-driving, no git/terminal tools — agents have those natively) |

## CLI verification results (2026-06-09, installed versions)

- **claude 2.1.168**: `--mcp-config <configs...>` accepts JSON files **or strings**;
  `--strict-mcp-config` available.
- **codex-cli 0.137.0**: `-c key=value` TOML dotted-path overrides; `codex exec resume <id>`;
  native streamable HTTP MCP (`codex mcp add --url`, `--bearer-token-env-var`) — no
  experimental rmcp flag needed at this version.
- **@modelcontextprotocol/sdk ^1.29 + zod ^4**: zod 4 is a supported peer; CJS interop and
  electron-vite main-bundle build verified.

> **Deviation from plan (P1):** the CapabilityService codex-version probe (gating MCP
> injection on older codex builds that lack native streamable-HTTP) was deferred — the
> installed 0.137.0 supports it natively, older versions can't be tested here, and
> `agents.mcp.enabled` is the escape hatch if an old codex rejects the `-c mcp_servers.*`
> overrides. Revisit if a user reports startup failures on an older codex.

### Codex sandbox vs MCP tool calls (found in P1 manual verification)

Verified by standalone repro (stateless SDK server + codex 0.137, 2026-06-09):

- Under `--full-auto` (= `workspace-write` sandbox + on-failure approvals), codex
  completes `initialize` / `tools/list` but **never sends `tools/call`** — it fails
  client-side with `"user cancelled MCP tool call"`. Neither
  `approval_policy="never"`, `sandbox_workspace_write.network_access=true`, nor
  project `trust_level="trusted"` unblocks it.
- The only working combination is `approval_policy="never"` **and**
  `sandbox_mode="danger-full-access"` (= `--dangerously-bypass-approvals-and-sandbox`).
  Both are required; CLI flags like `--full-auto` override later `-c` equivalents, so
  the fix lives in `headlessFlags`, not the injection recipe.
- Kleron's codex `headlessFlags` therefore use `--dangerously-bypass-approvals-and-sandbox`
  — consistent with Claude's `--dangerously-skip-permissions`; worktrees remain the
  isolation model. A stdio proxy shim would restore sandbox compatibility if ever needed.
- With that, a 90 s blocking tool call completes under
  `-c mcp_servers.kleron.tool_timeout_sec=14400` (default is 60 s).
- Stateless per-request server+transport is sufficient for codex (GET SSE is optional);
  its OAuth well-known probes 404/400 harmlessly.

### Claude one-shot interactivity (found in P1 manual verification)

Native interaction tools only flow over the stream-session control protocol. One-shot
Claude spawns (`-p --dangerously-skip-permissions`) have no way to ask the user
anything, so `issueSession` now carries `transport: 'one-shot' | 'stream-session'` and
`kleron_ask_user` registers whenever the transport is one-shot — for every brand,
Claude included. Task tools stay native-only for Claude (TaskCreate/TaskUpdate work
headless and already drive the checklist).

Blocking-interaction cleanup: when a pending interaction times out or is cancelled
main-side, `kleronMcp:interaction-cancelled` broadcasts `{conversationId, requestId}`
and the chat store drops the dead question card.

## Architecture

### Adapter modules

- `src/shared/adapters/` — pure TS, importable by main + renderer:
  - `types.ts` — `KleronAgentAdapter`, `AdapterCapabilities`, `McpInjectionRecipe`,
    `KleronMcpEndpoint`
  - `claude.ts` / `codex.ts` / `cursor.ts` / `ollama.ts` / `pi.ts` — per-brand descriptors
  - `index.ts` — `ADAPTERS` registry + `getAdapter(brand)`
  - `markerGrammar.ts` — typed fallback grammar spec (impl deferred)
  - `planPrompt.ts` — emulated plan-mode prompt template (used Phase 2)
- `src/main/adapters/` — runtime: brand session implementations (Phase 2), marker parser stub.

Key capability fields: `nativeInteractionTools`, `mcp`, `planFlow` (`native|emulated|none`),
`multiTurn` (`stream-session|resume-exec|prompt-replay|none`), `permissionModes`,
`taskSource` (`native-task-tools|todo-list|mcp|none`), `usesMarkerFallback`.

Renderer integration is **additive**: `AgentConfig` gains an optional `adapter` field and
`useAgentConfig.ts` gains `adapterOf(agent)`; existing `headlessFlags`/`streamInputFlags`
stay where they are in v1.

### Internal MCP server (main process)

- `KleronMcpService` — `@modelcontextprotocol/sdk` `StreamableHTTPServerTransport` over Node
  `http` on `127.0.0.1`, random port, lazy-start, stopped on `before-quit`.
- Routing `POST/GET/DELETE /mcp/:sessionToken`; one McpServer+transport per session token;
  401 for unknown tokens. A missing `Authorization` header is accepted there; a mismatched
  `Authorization: Bearer` is a 401.
- Token-free route `/mcp` (WS38-4): the session comes from `Authorization: Bearer <token>`
  alone, which is required. Codex uses it.
- Before any token lookup, a request whose `Host` isn't `127.0.0.1:<port>` or
  `localhost:<port>`, or that carries any `Origin` header, gets a 403. This covers the gate
  route too. Refusals are logged as `request-refused`.
- Session registry: `issueSession({conversationId, brand}) → KleronMcpEndpoint`;
  `bindTerminal(token, terminalId)` (one-shot tab ids arrive late — synthetic events buffer
  until bound, 10 s drop guard); `revokeByConversation()` on process exit/interrupt.
- `KleronMcpInteractionBroker` — pending-interaction map for blocking tools; timeout from
  `agents.mcp.interactionTimeoutMinutes` (default 30) → error tool result; cancellation on
  revoke.

### Synthetic-StreamEvent normalization (the core trick)

MCP parity tools emit events shaped exactly like Claude's native ones via
`broadcast('parser:event', ...)`, so existing UI renders unchanged:

| MCP tool | Synthetic event | Existing UI path |
|---|---|---|
| `kleron_ask_user` | `agent:permission-request`, toolName `AskUserQuestion` | ChatPermissionPrompt questionnaire; answer resolves the blocked call |
| `kleron_propose_plan` | `agent:permission-request`, toolName `ExitPlanMode` | Plan card approve/reject; rejection feedback returned as tool result |
| `kleron_task_create/update` | `agent:tool-use`, toolName `TaskCreate`/`TaskUpdate` | stdoutParser Task* branch → checklist |
| `kleron_report_progress` | `agent:reasoning` | text part |
| gated domain tools | `agent:permission-request`, real tool name | generic allow/deny card + always-allow |

Claude registers **no parity tools** (native mechanisms already flow through the control
protocol) — only `kleron_report_progress` + domain tools.

Response routing requires zero renderer change: the existing
`claudeStream:respondToPermission` IPC handler branches on
`requestId.startsWith('kleron-mcp:')` → broker, else delegates to
`claudeStreamSessionService` as today.

### Ephemeral injection

- **Claude** (every session, stream and one-shot): `--mcp-config <userData>/mcp/kleron-<token>.json`.
  The bridge writes the file with mode `0600` (directory `0700`), so the token stays off the
  world-readable argv (WS38-4). Inline JSON is only the fallback for an endpoint issued
  without a file. Leftover `kleron-*.json` files are swept once at startup.
  `--strict-mcp-config` behind `agents.mcp.strictClaudeConfig` (default off).
- **Codex**: `-c mcp_servers.kleron.url="<token-free /mcp URL>"` +
  `-c mcp_servers.kleron.bearer_token_env_var="KLERON_MCP_TOKEN"`, with `KLERON_MCP_TOKEN`
  in the spawn env. No token on argv. Gated by CapabilityService version probe.
- **Cursor** (`cursor-mcp-plugin`, WS38-3): `--plugin-dir <userData>/cursor-plugins/kleron-mcp/`.
  The plugin's `mcp.json` names one `kleron` server whose URL is `${env:KLERON_MCP_URL}`,
  and each turn carries its own `KLERON_MCP_URL` in the spawn env. Nothing is written to the
  project's `.cursor/mcp.json`; a `kleron` entry an earlier Kleron left there is swept on
  start. Cursor names the server `plugin-kleron-mcp-kleron`, which the Familiar gate maps
  to `kleron`.
- `useKickoff.ts`: when `adapterOf(agent).mcpInjection.kind !== 'none'` and
  `agents.mcp.enabled`, issue endpoint → append args → bind terminal after `openTab`.

### Phase 2 — plan parity + Codex sessions (summary)

`AgentSessionService` facade (brand-keyed, ClaudeStreamSessionService surface) with
`CodexExecSession` (`exec` / `exec resume <threadId>`, stable `stream:<convId>` terminal id);
`claudeStream:*` channels kept as aliases. CodexParser gains `turn:start/end` + native
`todo_list` → TaskCreate/TaskUpdate diffing. AgentSelectorBar gates move from
`brand === 'claude'` to `capabilities.permissionModes`. Emulated plan mode prepends the
`<kleron_plan_mode>` block from `planPrompt.ts`; Codex `--sandbox read-only` hardening to be
verified. Settings: `chat.codexMultiTurn`, `agents.planFlow.enabled`, `agents.mcp.alwaysAllow`.

### Phase 3 — kanban store (summary)

`<project>/.kleron/board.json` + `board/<taskId>-<slug>.md` cards (frontmatter: `taskId`
ULID, `title`, `status`, `priority`, `labels`, `created`, `updated`, `order`; gray-matter
parsing preserving unknown keys). `KanbanService` (atomic writes, resolves against project
root — never agent/worktree cwd), chokidar watcher → `kanban:changed`,
`kanbanHandlers.ts` IPC, MCP tools (reads free, writes gated). No board panel UI in this
scope — the 0.9 panel phase renders the same store. Settings: `kanban.enabled`,
`kanban.autoInitBoard`.

### Marker fallback (spec only, future Ollama phase)

`⟦KLERON:<verb> <one-line JSON>⟧` (ASCII alias `[[KLERON:…]]`); verbs
`ask_user | propose_plan | task_create | task_update | progress`; payloads typed to mirror
the MCP tool input schemas (single source of truth); fence-aware streaming scan. Answer-back
via synthetic user message `⟦KLERON:result {…}⟧`. Parser stub throws until the Ollama
adapter phase.

## Verification (per phase)

`npm run lint && npm run typecheck && npm run test:run` + manual from the main checkout:

- **P1**: Claude stream chat unaffected (injection on AND `agents.mcp.enabled=false`); Codex
  prompt "use kleron_ask_user to ask my favorite color" → questionnaire renders, answer
  reaches model; task tools drive checklist; kill codex mid-question → pending cancels
  cleanly; `~/.claude.json` / `~/.codex/config.toml` untouched.
- **P2**: 3-turn Codex chat retains context; Codex plan mode → no writes, plan card,
  reject→revision, approve→implements next turn; gated preview tool prompts; always-allow
  persists; Claude plan mode bit-identical.
- **P3**: agent creates+moves card via gated prompts; external (Obsidian) edit fires
  `kanban:changed`; foreign frontmatter keys preserved; `taskId` stable; board diffs cleanly
  in git.
