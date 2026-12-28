---
title: Grok Build (grok) ACP Chat Agent Spec
created: '2026-12-21T03:45:47.589Z'
updated: '2026-12-21T03:45:47.589Z'
---
**Status:** Proposed (following WS11-11 probe `[[spike-grok-acp-probe]]`, 2026-12-20)  
**Target integration branch:** `ws68/integration` (branched from `0-30-0/integration`)  
**Reference template:** Muse ACP adapter (`src/main/adapters/muse/`, `src/shared/adapters/muse.ts`, `src/main/ipc/museHandlers.ts`, `src/renderer/src/composables/useMuseModels.ts`)  
**Terms audit:** `docs/provider-terms-audit.md` (§1, §5 SpaceXAI / Grok Build)

---

## 1. Goal & Non-Goals

### Goal
Add **Grok Build** (`grok`), SpaceX Super Intelligence's terminal coding agent, as a first-class Kleron interactive chat agent over the shared ACP client (`src/main/adapters/acp/AcpChatSession.ts`), with native Landlock/Seatbelt sandboxing (`--sandbox workspace`), full permission gating, and SpaceXSI terms guardrails.

### Non-Goals (this workstream)
- **Cursor deprecation:** Keep `src/main/adapters/cursor/` in maintenance mode until SpaceXSI's unified `agent-host` migration settles and legacy Cursor subscriptions transition (`[[spike-grok-acp-probe]]` Check 10).
- **Familiars / unattended orchestration on Grok:** Do **not** add `'grok'` to `TOOL_GATE_BRANDS`, `familiar/squad.ts`, or the delegate runner roster in this workstream. Per `docs/provider-terms-audit.md`, unattended/headless orchestration on a consumer subscription crosses SpaceXSI's AUP/Consumer-vs-Enterprise boundary and would require `XAI_API_KEY`-only enforcement in a future card.
- **Plan-quota HUD polling:** Do **not** read `~/.grok/auth.json` or call `grok.com` endpoints. `grok usage --json` is not yet implemented on `1.0.116`; defer `ProviderUsageService` integration until SpaceXSI enables it (verified in Card 1).
- **Custom ACP client layer:** Reuse `AcpChatSession`, `AcpEventDialect`, `AcpPermissionDialect`, and `bindAcpSessionMcp` directly. Zero parallel transport abstractions.

---

## 2. Architecture & Wire Contract

All wire findings below were verified live against `grok 1.0.116 (d45bc0d81417)` in `[[spike-grok-acp-probe]]`. Card 1 re-verifies them against the unified `agent-host` build (`grok.com/product/build/install.sh` / `grok update --channel unified`) before Card 2 codes the dialect.

### 2.1 Binary Discovery & Launch
- **Command:** `grok` (installed by `x.ai/cli/install.sh` or `grok.com/product/build/install.sh` into `~/.grok/bin` and symlinked into `~/.local/bin`).
- **Well-known dir:** Add `~/.grok/bin` to `wellKnownExecutableDirs('grok')` in `src/main/platform/executable.ts` so Kleron finds `grok` even when the user's non-interactive login shell omits `~/.grok/bin` from `PATH`.
- **Spawn argv:**
  ```ts
  // Without sandbox
  ['agent', '--no-leader', 'stdio']
  // With native sandbox enabled (Card 4)
  ['--sandbox', sandboxProfile, 'agent', '--no-leader', 'stdio']
  ```
  - **Always pass `--no-leader`** for per-conversation process isolation (never attach to `~/.grok/leader.sock`).
  - **Never pass `--always-approve`** (permissions flow through ACP `session/request_permission`).
- **Containment role:** `containment: { role: 'acp-grok' }` passed to `spawnAcpProcess`.
- **Auth ownership:** `grok` owns sign-in end to end (`grok login --oauth` / `grok login --device-auth`, or `XAI_API_KEY`). Kleron never reads `~/.grok/auth.json`.
  - **Note on anonymous free trial:** `grok 1.0.116` auto-provisions a free `grok.com` trial token on first `session/new` when unauthenticated (2 RPS, `grok-4.7` only, grants full training rights under Consumer ToS §4). `grok models` prints `You are not authenticated.` before login and `You are logged in with grok.com.` after. Surface a clear sign-in / data-handling notice in Settings so users know to run `grok login` and check their training opt-out toggle.

### 2.2 `AcpChatProfile` & `_x.ai/*` Dialect (`src/main/adapters/grok/grokChat.ts`)
Mirror `src/main/adapters/muse/museChat.ts`:

- **Handshake & capabilities:** `protocolVersion: 1`, `loadSession: true`, `mcpCapabilities: { http: true, sse: true }`, `sessionCapabilities: { list, resume, close }` (no `fork` → `capabilities.sessionFork: false`).
- **MCP attachment:** Standard `bindAcpSessionMcp({ ...opts, brand: 'grok' })` passes `mcpServers: [{ type: 'http', name: 'kleron', url: 'http://127.0.0.1:<port>/mcp/<token>', headers: [] }]` on `session/new` and `session/load`. Verified POST-only, `Host: 127.0.0.1:<port>`, no `Origin` header.
- **Replay marking (`profile.isReplay`):**
  ```ts
  isReplay: (params) => Boolean((params._meta as Record<string, unknown> | undefined)?.isReplay)
  ```
- **Permission dialect (`GROK_PERMISSION_DIALECT`):**
  - `rejectionEndsTurn: true` (denying with `reject-once` immediately settles `session/prompt` with `stopReason: 'cancelled'`, `_meta.cancellationCategory: 'PermissionRejected'`).
  - **Own-MCP auto-allow (`isOwnMcpCall`):** Grok wraps MCP invocations in built-in `use_tool` (`toolCall._meta?.['x.ai/tool']?.name === 'use_tool'`, `rawInput: { variant: 'UseTool', tool_name: '<server>__<tool>', tool_input }`, `title: '<server>__<tool>'`). Match `tool_name` / `title` prefix against the bound Kleron MCP server name so Kleron's own tools auto-allow without prompting.
  - **Tool canonicalisation:**
    - `run_terminal_command` (`kind: 'execute'`, `rawInput.variant === 'Bash'`, `rawInput.command`) → shell tool
    - `write` / `edit` (`kind: 'edit'`, `rawInput.variant === 'Write'`, `rawInput.file_path`) → file edit tool
    - `search_tool` / `use_tool` (`_meta['x.ai/tool']`) → MCP discovery & invocation
- **Models, effort, and plan mode (`grokConfigFor`):**
  - `configOptions` exposes `id: 'model'` (`category: 'model'`) and `id: 'reasoning_effort'` (`category: 'thought_level'`, values `low`, `medium`, `high`, `xhigh` — never Claude-only `max`/`ultracode`). Apply via standard `session/set_config_option`.
  - **Plan mode:** `session/new` omits `modes`, but `session/set_mode` accepts `'default'` and `'plan'` (emitting `current_mode_update`). Map Kleron's plan toggle to `session/set_mode({ sessionId, modeId: mode === 'plan' ? 'plan' : 'default' })`.
- **Usage mapping (`GROK_EVENT_DIALECT`):**
  - `usageSource: 'grok'`
  - Extract token & cost telemetry from `promptResult._meta.usage` (and `_x.ai/session_notification` `response_completed` / `turn_completed`): `inputTokens`, `outputTokens`, `cachedReadTokens`, `cacheCreationTokens`, `reasoningTokens`, `costUsdTicks` (`ticks / 1e10` USD), plus `contextLimit` from `availableModels[i]._meta.totalContextTokens` (`256000`).
- **Lifecycle:**
  - Stdin EOF exits `code=0` in `~350 ms`; SIGTERM exits `code=143` in `382 ms`; `session/cancel` settles in `14 ms`.
  - Idle RSS is `~401 MB`: keep `grok.idleTimeoutMinutes` (default `30`), `grok.turnTimeoutMs` (default `120_000`), and `grok.suspendTimeoutDuringTools` (default `true`).

### 2.3 Native Sandbox Policy (Card 4)
- **Setting:** `chat.grokSandbox: 'off' | 'workspace'` (default `'workspace'` or gated via Experience Modes — see §3).
- **Launch:** Prepend `--sandbox workspace` before `agent --no-leader stdio` when enabled.
- **WS24-9 fixes:**
  - `git commit` in `.claude/worktrees/<id>` passes out of the box (`exit 0`, `.git/hooks` stays read-only → S9 satisfied natively!).
  - `npm install` fails on `~/.npm` (`EACCES`) under `workspace`; inject `npm_config_cache` pointing to a per-session `/tmp/kleron-grok-npm-<id>` dir in `spawnEnv` when `chat.grokSandbox === 'workspace'` so `npm install` succeeds out of the box.
- **S8 (`~/.ssh` read-deny):**
  - `--sandbox workspace` leaves `~/.ssh` readable by default. If Card 1 confirms Grok's `sandbox.toml` `deny` list enforces S8 without breaking worktree git or user toolchains, wire it in Card 4; otherwise document the read-deny limitation explicitly in the Grok Build row of `[[spec-agent-sandboxing]]` per S8.

---

## 3. Data Shapes, Settings & Experience Modes

### 3.1 Shared Types & Contracts
- `src/shared/adapters/types.ts`: append `'grok'` to `AGENT_BRANDS`.
- `src/shared/adapters/grok.ts` (new, mirror `muse.ts`):
  ```ts
  export const GROK_ADAPTER: KleronAgentAdapter = {
    brand: 'grok',
    capabilityId: 'cli.grok',
    parser: 'none',
    capabilities: {
      mcp: 'streamable-http',
      planFlow: 'native',
      multiTurn: 'stream-session',
      permissionModes: ['auto', 'plan'],
      taskSource: true,
      sessionResume: true,
      liveSteer: false, // verify during Card 1/2
      sessionFork: false,
    },
    mcpInjection: NO_MCP_INJECTION,
    shellGate: IN_PROCESS_SHELL_GATE,
  }
  ```
- `src/shared/adapters/index.ts`: register `grok: GROK_ADAPTER`, add `'grok'` to `NO_CLI_BRANDS`.
- `src/shared/capabilities.ts`: add `'cli.grok'` to `CapabilityId`, brand map, label (`'Grok Build CLI'`), install hint (`https://grok.com/product/build`), and `GROK_MIN_VERSION = '1.0.116'`.
- `src/shared/agentBrands.ts`: `AGENT_BRAND_LABELS.grok = 'Grok Build'`, `AGENT_BRAND_ICONS.grok = 'i-tabler-terminal-2'` (or matching brand icon).
- `src/shared/streamEvents.ts`: add `'grok'` to `UsageSource`.
- `src/shared/grokCatalog.ts` (new, mirror `museCatalog.ts`): `GrokCatalogModel`, `GrokCatalogHealth`, `GrokModelList`.
- `src/shared/ipc/contract.ts`:
  - `'grok:isInstalled': () => boolean`
  - `'grok:listModels': (payload: boolean) => GrokModelList`

### 3.2 Settings & Experience Modes (`src/shared/settings/`)
Add to `types.ts`, `defaults.ts`, `metadata.ts`, and `sections.ts` (accounts keywords):

| Key | Type | Default | Tier (`metadata.ts`) | Notes |
|---|---|---|---|---|
| `grok.turnTimeoutMs` | `number` | `120_000` | `'ungated'` *(runtime tuning, mirrors `muse.turnTimeoutMs`)* | Stall watchdog timeout. |
| `grok.suspendTimeoutDuringTools` | `boolean` | `true` | `'ungated'` *(runtime tuning, mirrors `muse.suspendTimeoutDuringTools`)* | Pause watchdog while tools run. |
| `grok.idleTimeoutMinutes` | `number` | `30` | `'ungated'` *(runtime tuning, mirrors `muse.idleTimeoutMinutes`)* | Idle reap threshold (~401 MB RSS). |
| `chat.grokSandbox` | `'off' \| 'workspace'` | `'workspace'` | `{ values: { lite: 'workspace', nimble: 'workspace' } }` | Kernel Landlock/Seatbelt sandbox profile. Update `[[spec-experience-modes]]` Tier decisions table and ensure `src/shared/settings/__tests__/modes.test.ts` passes. |

*(If we decide to ship behind an opt-in flag `grok.enabled`, give it `tier: { min: 'nimble' }` and record in `[[spec-experience-modes]]`; otherwise mirror Muse/Kiro where presence of the installed CLI enables it.)*

### 3.3 SpaceXSI Terms & Data-Handling UI Copy (`ProviderBrandSettings.vue`)
- **Label:** Keep `"Grok Build"` strictly descriptive; never use it in a Kleron feature name (Consumer ToS §4).
- **Sign-in guidance:** Point users to `grok login` (`--oauth` or `--device-auth`) or `XAI_API_KEY`.
- **Data-handling notice:** Clearly inform users that under SpaceXSI Consumer Terms (§4), logged-in chats may be used to train models unless opted out in `grok.com` settings, and anonymous free-trial sessions grant full training rights (whereas Enterprise / API terms prohibit training).

---

## 4. Card Breakdown

| Card | Wave | Scope | Depends On |
|---|---|---|---|
| **1. Pre-flight unified `agent-host` & `sandbox.toml`** | Wave 1 | Throwaway probe against `grok.com/product/build/install.sh` (`agent-host`): verify ACP wire parity (`_x.ai/*`, `configOptions`, `session/set_mode`, `isReplay`, MCP, permissions, usage), check `grok usage --json`, inspect multi-model list, and test `sandbox.toml` `deny` on `~/.ssh` (S8). Update `[[spike-grok-acp-probe]]` & this spec. No product code. | — |
| **2. Grok Build ACP adapter, IPC & fixtures** | Wave 2 | `src/main/adapters/grok/{grokAcp,grokChat,grokCatalog,session}.ts`, `src/main/ipc/grokHandlers.ts`, `src/main/index.ts`, `AgentSessionService.ts`, `CapabilityService.ts`, `platform/executable.ts` (`~/.grok/bin`), `src/preload/domains/agents.ts`, `preload/__tests__/contract.test.ts`, sanitized NDJSON fixtures + `fakeAcpAgent` unit tests. | Card 1 |
| **3. Brand registration, settings & chat UI** | Wave 3 | `src/shared/` (`adapters/grok.ts`, `grokCatalog.ts`, `agentBrands.ts`, `capabilities.ts`, `streamEvents.ts`, `models/pickerPrefs.ts`, `ipc/contract.ts`, `settings/*`, `commands.ts`), `src/renderer/src/` (`useGrokModels.ts`, `useAgentConfig.ts`, `useChatSend.ts`, `useProviderStatus.ts`, `AgentSelector.vue`, `ProviderBrandSettings.vue` with SpaceXSI data-handling & `grok login` copy, `ModelCliStep.vue`, `providerBrands.ts`, `chatMode.ts`, `useAgentCommands.ts`), `[[spec-experience-modes]]` tier row, adapter/brand/modes unit tests. | Card 2 |
| **4. Native sandbox wiring & docs** | Wave 4 | Pass `--sandbox <profile>` from `chat.grokSandbox`, inject temp `npm_config_cache` in `spawnEnv` for WS24-9 #2, wire `sandbox.toml` S8 `deny` if Card 1 confirmed it (else document S8 disclosure), verify WS24-9 + S8 + S9 + MCP live, and update `[[spec-agent-sandboxing]]` + `docs/provider-terms-audit.md` status to production. | Card 2, Card 3 |

---

## 5. Verification Plan
- Unit tests: `grokChat.test.ts` (replaying sanitized NDJSON fixtures via `fakeAcpAgent` covering init, MCP `use_tool` auto-allow, shell/edit permission allow & deny `rejectionEndsTurn`, `configOptions` model/effort, `session/set_mode` plan, `isReplay`, `_meta.usage`), `adapters.test.ts`, `agentBrands.test.ts`, `preload/__tests__/contract.test.ts`, `settings/__tests__/modes.test.ts`.
- Live smoke test (Card 4): fresh worktree chat with `chat.grokSandbox = 'workspace'` running MCP tool call, file edit, named-branch `git commit`, `npm install`, outside-write denial, and S8 `~/.ssh` check.
