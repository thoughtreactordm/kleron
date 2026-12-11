---
title: 'Spec: ACP / Gemini Rich Tool Cards & Multi-Root Workspace Access'
created: '2026-12-08T02:00:10.835Z'
updated: '2026-12-08T02:00:10.835Z'
---
# Spec: ACP / Gemini Rich Tool Cards & Multi-Root Workspace Access

**Workstream:** WS53 (`0.29.0 Stabilization`)  
**Sources:** [[0-28-x-bug-hitlist]], [[codebase-audit-2026-12]] (§1)  
**Scope:** Bring Antigravity (`agy acp`) — and Kiro where it shares the ACP layer — to parity with Claude Code for (1) readable, rich tool cards in chat and (2) multi-root workspace access & system steers.

---

## 1. Rich Tool Cards for ACP / Antigravity Chats

### Diagnosis (verified against `agy acp` 1.5.18 fixtures)

Comparing `src/main/services/streamParser/toolMessages.ts` (used by Claude & Cursor) against `src/main/adapters/acp/events.ts` and the recorded traces in `src/main/adapters/antigravity/__fixtures__/agy-acp/`:

1. **ACP never calls `formatToolMessage` / `formatKleronTool`.**
   - `events.ts:312-322` sets `message: call.title ?? toolName`.
   - `agy acp` sets `title` to raw strings like `"Run mcp_kleron_kleron_wiki_read"` or `"Run grep_search"`, so Kleron's chat cards show raw `mcp_…` / `some_tool` strings instead of `"Read doc: architecture"`, `"Create card: …"`, `"List workstreams"`, etc.
2. **Non-MCP `agy` built-in tools arrive with `kind: "other"` and a raw `update.name`.**
   - `AGY_EVENT_DIALECT.patchToolCall` (`src/main/adapters/antigravity/agyChat.ts:115-124`) only inspects `update.name` for `mcp_<server>_<tool>`.
   - Built-in `agy` tools (`grep_search`, `find_by_name`, `list_dir`, `search_web`, `read_url_content`, `invoke_subagent`, `update_steps`, `manage_task`, `view_file_outline`, etc.) fall through to `toolName = call.title` (e.g. `"Run grep_search"`), which breaks `toolCategory()` / `toolIcon()` / `toolHue()` / `toolFacts()` in `src/renderer/src/utils/toolPartUi.ts`.
3. **`agy`'s `rawInput.toolSummary` is discarded for non-shell tools.**
   - Every `agy` tool call includes a human-readable `toolSummary` (e.g. `"List existing workstreams"`, `"Search ACP and chat tool card mapping"`).
   - `AGY_EVENT_DIALECT.toolInput` (`agyChat.ts:128-132`) keeps `toolSummary` only as `description` when `call.kind === 'execute'`, and drops it everywhere else.
4. **Kleron MCP label table is incomplete.**
   - `KLERON_TOOL_LABELS` in `src/main/services/streamParser/toolMessages.ts` predates newer Kleron MCP tools (`workspace_info`, `preview_navigate`, `preview_screenshot`, `preview_snapshot`, `preview_console`, `preview_network`, `preview_wait_for`, `preview_viewport`, `create_artifact`, `screenshot_artifact`, `chat_search`, `run_checks`, `ask_user`, `task_create`, `task_update`, `kanban_assign_to_me`, `kanban_unassign`, `delegate_route`, `squad_*`, `space_dispatch`).
5. **Known `agy acp` wire limitation (document honestly, don't fake):**
   - `agy acp` omits `content` and `rawOutput` on completed `read_file` and non-Kleron MCP calls (`login-tools.ndjson:13`, `login-mcp.ndjson:16`). Kleron's own MCP calls already backfill results via `resolveMcpResult` (`agySession.ts:79-80`); for `read_file` and third-party MCP servers, the card can show a rich header/summary, path deep-link, and input params, while gracefully omitting an empty body.

### Design

1. **Preserve raw tool name on `AcpToolCall` (`events.ts` + `agyChat.ts`)**
   - Add optional `rawName?: string` and `summary?: string` fields to `AcpToolCall`.
   - In `AGY_EVENT_DIALECT.patchToolCall`:
     - Capture `call.rawName = name` whenever `typeof update.name === 'string'`.
     - Capture `call.summary = rawInput.toolSummary` when it's a non-empty string (instead of dropping it silently).
     - Keep `agyMcpTool(name)` parsing for `mcp_<server>_<tool>` (and verify server names containing hyphens/underscores — `mcp_kleron_kleron_wiki_read` and `mcp_nuxt-ui-remote_get-component` both split cleanly when matched against the known session MCP server names first, falling back to the regex).
2. **Canonicalize `agy` built-in tool names & input keys (`agyChat.ts`)**
   - Map `agy` built-in `rawName` values onto Kleron's canonical tool names (same names `toolPartUi.ts` and `toolFacts.ts` already handle):
     - `read_file` / `view_file` → `Read` (`Path`/`AbsolutePath` → `file_path`, `StartLine` → `offset`, `EndLine` → `limit`)
     - `write_file` → `Write`, `edit_file` / `replace_file_content` / `multi_replace_file_content` → `Edit`
     - `run_command` → `Bash` (`CommandLine` → `command`, `Cwd` → `cwd`, `toolSummary` → `description`)
     - `grep_search` → `Grep` (`Query` → `pattern`, `SearchPath` → `path`)
     - `find_by_name` → `Glob` (`Pattern` → `pattern`, `SearchDirectory` → `path`)
     - `list_dir` → `LS` (`DirectoryPath` → `path`)
     - `search_web` → `WebSearch` (`query`), `read_url_content` → `WebFetch` (`Url` → `url`)
     - `invoke_subagent` → `Agent` (`Role` / `Prompt` → `description`)
     - `update_steps` → `TodoWrite`
   - Unknown non-MCP `rawName` values pass through as `call.rawName` (never `"Run some_tool"`), so `toolPartUi.ts` matches them cleanly.
3. **Unify chat summary formatting (`events.ts` + `toolMessages.ts`)**
   - Route `toolUseEvent` in `src/main/adapters/acp/events.ts` through the shared `formatToolMessage(toolName, args)` from `src/main/services/streamParser/toolMessages.ts`:
     - **Kleron MCP tools** (`mcp__kleron__kleron_*`): formatted via `formatKleronTool` (expanded to cover all current Kleron MCP tools so Claude, Cursor, Kiro, and Antigravity all benefit).
     - **Canonical built-in tools** (`Read`, `Edit`, `Write`, `Bash`, `Grep`, `Glob`, `LS`, `WebSearch`, `WebFetch`, `Agent`): formatted with concise one-line detail (e.g. `Grep: "pattern" in src/`, `Glob: **/*.ts`, `WebSearch: query`, `Agent: Codebase Researcher`), falling back to `call.summary` (`toolSummary`) when present.
     - **Third-party MCP tools** (`mcp__<server>__<tool>`): format as `<server>: <humanized tool>` (or `<server>: <call.summary>` when `toolSummary` is present) instead of `"Run mcp_foo_bar"`.
   - Keep `toolInput` normalized (`file_path`, `pattern`, `path`, `url`, `command`, etc.) so `ChatToolCard.vue`, `toolFacts.ts`, `kleronToolWidget.ts`, and `RoundPart.vue` render icons, hues, deep-links, facts, and rich Kleron widgets identically across Claude and Antigravity.

### Acceptance Criteria
- Kleron MCP calls in Antigravity chats render with the exact same friendly titles, icons, hues, and rich widgets (`KleronCardWidget`, doc deep-links, etc.) as Claude chats — no raw `Run mcp_kleron_…` titles.
- Non-Kleron MCP calls render cleanly as `<server>: <tool or summary>` without raw `mcp__` prefixes in the header.
- Built-in `agy` tools (`grep_search`, `find_by_name`, `list_dir`, `search_web`, `invoke_subagent`, `update_steps`, etc.) get proper category icons, theme hues, and human-readable summaries.
- Fixture-backed unit tests in `src/main/adapters/antigravity/__tests__/agyChat.test.ts` and `src/main/adapters/acp/__tests__/events.test.ts` cover Kleron MCP, third-party MCP, and `agy` built-in tools.

---

## 2. Multi-Root Workspace Access & Shared System Steers

### Diagnosis

1. **Missing `additionalDirectories` on ACP sessions (`agySession.ts`, `kiro/session.ts`)**
   - `agy acp` 1.5.18 explicitly advertises `sessionCapabilities.additionalDirectories: {}` (`login-tools.ndjson:3`).
   - `AcpChatSession.ts:647-654` already reads `deps.additionalDirectories?.(conversationId)`, populates `entry.roots = acpAllowedRoots(entry.cwd, extraDirs)`, and sends `additionalDirectories` on `session/new`, `session/load`, and `session/fork`.
   - **Neither `agySession.ts` nor `kiro/session.ts` passes `additionalDirectories`**, so ACP agents only ever receive the single `cwd` and are blocked from other folders in a multi-root Kleron workspace.
2. **System-prompt steers are Claude-only (`codebase-audit-2026-12` §1)**
   - `ClaudeStreamSession.ts:328-373` composes four steers: `sessionSteer`, `getWorkspaceSteer()`, `delegatorGuidance()`, and `PREVIEW_GUIDANCE`.
   - `agySession.ts`, `kiro/session.ts`, `perTurnCliSession.ts` (Codex/Cursor), and `http-agentic/session.ts` only pass `sessionSteer`.
   - Consequently, Gemini/Antigravity (and all non-Claude agents) are never told the workspace has multiple roots or to call `kleron_workspace_info`, nor given delegator or preview verification guidance.
   - Note: `agy acp` also advertises `_meta.antigravity.systemPrompt.append: true` — worth verifying during implementation whether passing the steer via `session/new` `_meta` works cleanly alongside `modeSteer` on first turn (fallback: keep the existing `modeSteer` path shared with `AcpChatSession`).

### Design

1. **Wire `additionalDirectories` for ACP sessions**
   - Add a shared helper (in `src/main/services/projectState.ts` or `src/main/util/resolveCwd.ts`) that resolves the extra available workspace folders for a conversation's space, excluding its primary `cwd` (and returning `[]` for pinned worktree / squad-isolated runs where the agent must stay inside its worktree).
   - Pass `additionalDirectories` into both `agySession.ts` and `kiro/session.ts`.
   - Verify with a quick live probe against `agy acp` that passing `additionalDirectories` on `session/new` lets `read_file` / `grep_search` / `write_file` reach secondary workspace folders (and verify whether `PreToolUse` edit hook in `agySession.ts` also allows/prompts cleanly for paths in those extra roots).
2. **Extract one shared session-steer builder (DRY)**
   - Extract the steer composition from `ClaudeStreamSession.ts` into a single shared helper (e.g. `src/main/kleron-tools/sessionSteers.ts`) that combines:
     - `sessionSteer` (experience mode + plan/interaction steer)
     - `getWorkspaceSteer()` (multi-root workspace summary, skipped for pinned worktree / squad runs)
     - `delegatorGuidance(...)` (when delegator is enabled; brand-neutral — `disabledNativeSubagentTool` only passed for Claude)
     - `PREVIEW_GUIDANCE` (when preview tools are available)
   - Wire all adapters onto this helper: Claude, Antigravity (`agySession.ts`), Kiro (`kiro/session.ts`), Codex & Cursor (`perTurnCliSession.ts`), and HTTP-Agentic (`http-agentic/session.ts`).
   - Clean up the stale comment in `src/main/services/delegate/delegatorGuidance.ts:15-19`.

### Acceptance Criteria
- In a multi-root Kleron workspace, Antigravity (and Kiro) sessions send `additionalDirectories` on `session/new` / `session/load` / `session/fork` and can read/search/edit files in secondary workspace folders.
- Pinned worktree / Familiar squad runs do **not** leak other workspace folders into `additionalDirectories`.
- Every adapter receives the same multi-root workspace, delegator, and preview steers via one shared helper (zero duplicated steer logic).
- Unit tests verify `additionalDirectories` derivation (multi-root, single-root, worktree isolation) and steer composition across adapters.
