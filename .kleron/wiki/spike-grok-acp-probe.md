---
title: Grok Build (grok) ACP Probe Findings (WS11-11)
created: '2026-12-21T03:37:29.044Z'
updated: '2026-12-21T03:37:29.044Z'
---
WS11-11 probe, 2026-12-20. Harness: `.claude/ws11-11-grok/` (`acp-probe.mjs`, `lifecycle-probe.mjs`, `sandbox-probe.mjs`, `sandbox-probe-2.mjs` — gitignored, no product code). Tested binary: `grok 1.0.116 (d45bc0d81417)` installed via `https://x.ai/cli/install.sh` on Linux (x86_64, Landlock kernel).

## Decision

**Option (c): Cut a Grok Build ACP adapter workstream on the shared `AcpChatSession` (`src/main/adapters/acp/`), and keep Cursor in maintenance mode for now.**

- **Why build the Grok Build adapter:** `grok agent --no-leader stdio` speaks clean ACP 1.0, attaches Kleron's loopback Streamable HTTP MCP server directly via `session/new` `mcpServers` without config edits or `--plugin-dir`, routes mutating shell, edit, and MCP tool calls through `session/request_permission`, exposes models and reasoning effort via standard `configOptions` (plus `plan` mode via `session/set_mode`), marks `session/load` replays explicitly (`_meta.isReplay: true`), exits cleanly on stdin EOF (`~350 ms`) and SIGTERM (`382 ms`), cancels in `14 ms`, reports full token/reasoning/cost usage on the ACP stream, and enforces a real kernel Landlock sandbox (`--sandbox workspace`) that keeps `.git/hooks` read-only and works alongside Kleron MCP.
- **Why not deprecate Cursor yet:** SpaceX Super Intelligence announced *"Cursor is now Grok Build"* on 2026-11-30 and is unifying both CLIs onto `agent-host` (`grok.com/product/build/install.sh` / `grok update --channel unified`). However, Grok Build's *The X Subscription* bills third-party models (Anthropic, OpenAI, Google) separately from prepaid Top-Up credits (Premium+ only) rather than inside the included pool, and legacy Cursor subscriptions / Composer 1.5–2 workflows still depend on `agent`. Re-evaluate Cursor deprecation after the unified CLI migration settles and legacy Cursor plans roll off.
- **One pre-implementation verification before coding:** Spot-check the **unified build** (`agent-host` from `grok.com/product/build/install.sh` / `grok update --channel unified`) to verify ACP wire parity with `1.0.116`, confirm whether `grok usage --json` is enabled there, and verify custom `sandbox.toml` `deny` rules for S8 (`~/.ssh`).

---

## Locked answers (Checks 1–10)

| # | Check | Locked Answer |
|---|---|---|
| 1 | **Install, version & auth** | `https://x.ai/cli/install.sh` installs `grok 1.0.116 (d45bc0d81417)` into `~/.grok/downloads/grok-<os>-<arch>` and symlinks `grok`, `agent`, and `gork` into `~/.grok/bin` and `~/.local/bin` (no sha256 check). Newer unified installer `https://grok.com/product/build/install.sh` (`x.ai/cli/unified/install.sh`, also advertised via `grok update --channel unified`) installs `agent-host` with `.sha256` verification and also links `cursor-agent`. Both defer to `<cursor-config>/grok-switch.json` (`schema: 1`, `state: "pending"\|"active"`). CLI owns sign-in end to end via `grok login` (`--oauth` browser loopback or `--device-auth` device-code) into `~/.grok/auth.json`, or `XAI_API_KEY` (unless enterprise policy sets `disable_api_key_auth`). Unauthenticated `session/new` auto-provisions a free `grok.com` trial token (`grok-4.7`, 2 RPS). |
| 2 | **Provider terms** | **🟢 Low** for interactive chat over unmodified `grok agent --no-leader stdio` — recorded with verbatim primary-source quotes from `spacexsi.com/legal/*` in `docs/provider-terms-audit.md`. Follows the WS40 design rule. **Two mandatory guardrails:** (1) refuse unattended Familiars on consumer/subscription sign-ins and require `XAI_API_KEY` (matching Antigravity WS40-10); (2) surface SpaceXSI's consumer training opt-out (and anonymous-trial training license) in Settings, and keep "Grok Build" purely descriptive. |
| 3 | **ACP handshake** | `grok agent --no-leader stdio` speaks ACP `protocolVersion: 1` with `loadSession: true`, `promptCapabilities: { image: true, audio: false, embeddedContext: true }`, `mcpCapabilities: { http: true, sse: true }`, `sessionCapabilities: { list, resume, close }` (no `fork`). Fits `AcpChatSession` cleanly as a new `AcpChatProfile` + `_x.ai/*` dialect. Full turn with thinking, tool calls, diffs, and MCP verified live. Always pass `--no-leader` for per-conversation isolation. |
| 4 | **MCP attachment** | **Yes.** `session/new` and `session/load` accept `mcpServers: [{ type: 'http', name, url: 'http://127.0.0.1:<port>/mcp/<token>', headers: [] }]` with zero edits to `~/.grok/config.toml`. Sends POST-only requests with `Host: 127.0.0.1:<port>`, **no `Origin` header**, `Accept: text/event-stream, application/json`, `Content-Type: application/json`, `User-Agent: grok-cli/1.0.116`. Passes Kleron's `KleronMcpService` WS38-4 Host and Origin checks out of the box. |
| 5 | **Permissions** | **Yes.** Mutating shell (`run_terminal_command`), file edit/write (`write`), and MCP (`use_tool`) arrive as standard `session/request_permission` with `allow-once`, `allow_always`, `reject-once` (plus `reject-always` on shell). **Denial ends the turn immediately (`rejectionEndsTurn: true`)**: returning `reject-once` settles `session/prompt` with `stopReason: "cancelled"`, `_meta.cancellationCategory: "PermissionRejected"`. Caveat: read-only/allowlisted calls (`search_tool`, `echo`) auto-approve internally, and Grok's Harness Compatibility imports `~/.claude/settings.local.json` rules by default. |
| 6 | **Models, modes & effort** | **Models & effort** arrive in standard ACP `configOptions` (`id: "model", category: "model"` and `id: "reasoning_effort", category: "thought_level"`, values `xhigh`/`high`/`medium`/`low`) and update live via `session/set_config_option`. **Plan mode:** `session/new` omits `modes`, but `session/set_mode` is implemented for exactly `default` and `plan` (rejects other IDs with `-32602`) and emits `current_mode_update`. CLI flags `-m/--model`, `--reasoning-effort`, and top-level `--permission-mode plan` also work. |
| 7 | **Native sandbox** | **Yes** (Linux Landlock / macOS Seatbelt via `--sandbox <profile>` or `GROK_SANDBOX`). Under `--sandbox workspace` in `.claude/worktrees/ws11-11-sbx`: outside writes blocked for **both** shell and built-in `write` tool (`EACCES`), loopback MCP still works, named-branch `git commit` **passes** (`exit 0`, benign `packed-refs.lock` warning), `.git/hooks` stays **read-only** (S9 passes!), `npm install` fails on default `~/.npm` (`EACCES`) but **passes** with `--cache /tmp/...` (network allowed), and `~/.ssh` is **readable** (S8 not blocked by default). Under `--sandbox strict`, `~/.ssh` is blocked (S8 passes) and loopback MCP works, but both `git commit` (`exit 128`) and `npm` (`exit 126`, fnm binary blocked) fail. |
| 8 | **Resume & lifecycle** | `session/load` restores conversation across restarts (recalled prior MCP arg verbatim) and marks every replayed notification with `params._meta.isReplay: true`. Stdin EOF exits `code=0` in `333–415 ms` (much cleaner than Kiro's >3 s hang). SIGTERM exits `code=143` in `382 ms`. `session/cancel` settles in `14 ms` (`stopReason: "cancelled"`, `MidTurnAbort`) and leaves the session usable. Idle RSS is `~401 MB` (single Rust proc; keep `idleTimeoutMs` reap like WS28-4). Mid-turn SIGKILL emits nothing before exit (Kleron must settle on child exit); reloading the killed session via `session/load` succeeds. |
| 9 | **Usage** | **Per-turn tokens & cost: Yes.** `session/prompt` returns `_meta.usage` (`inputTokens`, `outputTokens`, `totalTokens`, `cachedReadTokens`, `cacheCreationTokens`, `reasoningTokens`, `modelCalls`, `apiDurationMs`, `costUsdTicks`, `modelUsage`, `numTurns`), mirrored in `_x.ai/session_notification` (`response_completed`, `turn_completed`) and persisted in `grok usage <sessionId>`. Context limit is in `availableModels[i]._meta.totalContextTokens` (`256000`). **Plan quota HUD: No (not yet).** `grok usage --json` returns ``Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead.``, and `/usage` over ACP is sent to the model as text. |
| 10 | **Cursor parity** | Cursor desktop became the Grok Build desktop app on 2026-11-30 and the unified `agent-host` CLI is merging both binaries (`grok`, `agent`, `gork`, `cursor-agent`). Grok Build includes Grok 4.7 and Composer 2.5 on The X Subscription (Plus+), plus Anthropic/OpenAI/Google/open-weight models on Premium+. **What Cursor users would still lose today:** (a) third-party models drawn from a subscription's included pool (Grok Build bills third-party models separately at API list price from prepaid Top-Up credits, Premium+ only), and (b) legacy Cursor-only model IDs (`composer-2`, `composer-1.5`) or grandfathered Cursor team plans. |

---

## Detailed findings

### 1. Installers, channels, and auth (Check 1)

Two official installers exist as of December 2026:

1. **Stock installer** (`https://x.ai/cli/install.sh`, tested live):
   - Channels: `stable` (default), `alpha`, `enterprise` via `GROK_CHANNEL`. Primary mirror `https://x.ai/cli`, fallback `https://storage.googleapis.com/grok-build-public-artifacts/cli`.
   - Installs `grok 1.0.116 (d45bc0d81417)` to `~/.grok/downloads/grok-linux-x86_64`, symlinks `grok`, `agent`, and `gork` in `~/.grok/bin` and `~/.local/bin`, writes completions and shell RC block. **No checksum or signature check** (verifies non-empty + `--version`).
   - Defers to `<cursor-config>/grok-switch.json` (`schema === 1` and `state` in `["pending", "active"]`): downloads the binary but leaves `grok`/`agent`/`gork` links to Cursor CLI.
2. **Unified Grok Build installer** (`https://grok.com/product/build/install.sh` = `https://x.ai/cli/unified/install.sh`, advertised inside `1.0.116` as `grok update --channel unified`):
   - Installs `agent-host` (Grok + Cursor's embedded agent-host daemon) from `unified` / `unified-alpha`, **verifies `.sha256`**, runs `agent-host unpack` and `agent-host warm`, and symlinks `agent-host`, `grok`, `agent`, `gork`, and `cursor-agent` (respecting `grok-switch.json`).

**Authentication flow:**
- `grok login` owns sign-in end to end (`--oauth` browser loopback, `--device-auth` device-code). Tokens live in `~/.grok/auth.json` (`0600`).
- `XAI_API_KEY` is accepted unless disabled by enterprise login policy (`disable_api_key_auth` visible in `grok inspect`).
- `initialize` advertises `authMethods`: `cached_token` (default) and `grok.com` (*"Sign in with Grok"*).
- **Quirk observed:** Before login, `grok models` prints `You are not authenticated.`, yet invoking `session/new` over `grok agent --no-leader stdio` does **not** error — `1.0.116` auto-provisions a free `grok.com` trial token into `~/.grok/auth.json` (only `grok-4.7`, rate-limited at 2 RPS; `_x.ai/settings/update` carries `promo-supergrok-upsell`). Kleron should surface login status clearly (e.g., check `grok models` or let the user run `grok login` in a terminal) so users know whether they are on the anonymous trial (which grants SpaceXSI full training rights per Consumer ToS §4!) vs. their signed-in account.

### 2. ACP wire contract and `AcpChatSession` fit (Checks 3, 4, 5, 6)

**Launch command:**
```bash
grok [--sandbox workspace] agent --no-leader stdio
```
Always pass `--no-leader` (and never `--always-approve`) so Kleron gets an isolated per-conversation child process instead of attaching to `~/.grok/leader.sock`.

**Observed `initialize` capabilities (`1.0.116`):**
- `protocolVersion: 1`
- `agentCapabilities.loadSession: true`
- `agentCapabilities.promptCapabilities: { image: true, audio: false, embeddedContext: true }`
- `agentCapabilities.mcpCapabilities: { http: true, sse: true }`
- `agentCapabilities.sessionCapabilities: { list: {}, resume: {}, close: {} }` (no `fork` — `AcpChatSession` will cleanly skip `session/fork`)
- `agentCapabilities._meta`: `x.ai/fs_notify: true`, `x.ai/hooks` (`pre_tool_use`, `stop`, `subagent_stop`), `x.ai/capabilities`

**MCP attachment (`session/new` / `session/load`):**
Passed `mcpServers: [{ type: 'http', name: 'kleron-probe', url: 'http://127.0.0.1:<port>/mcp/<token>', headers: [] }]`.
Captured wire requests on our loopback server:
- Method: `POST` only (never `GET`/SSE)
- `Host`: `127.0.0.1:<port>` (exact match for Kleron's WS38-4 Host check)
- `Origin`: absent (`null` — passes Kleron's Origin refusal)
- `Accept`: `text/event-stream, application/json`
- `Content-Type`: `application/json`
- `User-Agent`: `grok-cli/1.0.116`
- RPC sequence: `server/discover` (ignores `-32601`) → `initialize` → `notifications/initialized` → `tools/list` → `tools/call`.
- Grok hides MCP tools behind deferred discovery (`search_tool`), then invokes them through `use_tool` with `rawInput: { variant: "UseTool", tool_name: "<server>__<tool>", tool_input: { ... } }` and `_meta["x.ai/tool"]: { name: "use_tool", ... }`.

**Permissions (`session/request_permission`):**
- Verified live for all three classes:
  - MCP tool (`use_tool`): `kind: "other"`, `title: "kleron-probe__kleron_probe_echo"`, options `always-allow` (`allow_always`), `allow-once` (`allow_once`), `reject-once` (`reject_once`).
  - File write (`write`): `kind: "edit"`, `rawInput: { variant: "Write", file_path, content }`, options `allow-edits-session` (`allow_always`), `allow-once` (`allow_once`), `reject-once` (`reject_once`).
  - Mutating shell (`run_terminal_command`): `kind: "execute"`, `rawInput: { variant: "Bash", command, description, is_background }`, options `always-allow` (`allow_always`), `allow-once` (`allow_once`), `reject-once` (`reject_once`), `reject-always` (`reject_always`).
- **Rejection behavior:** Returning `reject-once` immediately settles `session/prompt` with `stopReason: "cancelled"` and `_meta.cancellationCategory: "PermissionRejected"`. Set `rejectionEndsTurn: true` in the `AcpChatProfile`.
- **Dialect notes for `AcpPermissionDialect`:**
  - Identify Kleron's own MCP calls via `toolCall._meta?.['x.ai/tool']?.name === 'use_tool'` and `toolCall.rawInput?.tool_name` starting with `<kleronServerName>__` so Kleron auto-allows its own MCP server without showing a permission card.
  - Note: Grok's Harness Compatibility is on by default for `claude`, `cursor`, and `codex`, importing `~/.claude/settings.local.json` permissions, `~/.claude.json` MCP servers, and skills. Read-only / allowlisted commands (e.g. `search_tool`, `echo`) auto-approve inside Grok without emitting `session/request_permission`.

**Models, effort, and modes:**
- `session/new` returns standard `configOptions`:
  - `model` (`category: "model"`, `type: "select"`)
  - `reasoning_effort` (`category: "thought_level"`, `type: "select"`, values `xhigh`, `high`, `medium`, `low`)
- `session/set_config_option` succeeds live and emits `config_option_update` + `model_changed`.
- `session/new` omits `modes`, **but** `session/set_mode` accepts `default` and `plan` (rejecting `build`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions` with `-32602`) and emits `current_mode_update` (`currentModeId: "plan"`).
- `available_commands_update` advertises built-in slash commands (`compact`, `always-approve`, `context`, `session-info`, `deep-research`, `workflow`, `goal`, `loop`, `resume-claude`, `resume-codex`, `resume-cursor`) plus workspace/user skills.

### 3. Native sandbox matrix (Check 7 — WS24-9 & S8)

Tested live in a throwaway git worktree `.claude/worktrees/ws11-11-sbx` on named branch `ws11-11-sbx-test` with `grok --sandbox <profile> agent --no-leader stdio`:

| Check | `--sandbox workspace` | `--sandbox strict` | Notes |
|---|---|---|---|
| Loopback MCP (`127.0.0.1:<port>/mcp/<token>`) | **PASS** | **PASS** | Sandbox confines child shells & file tools, not Grok's MCP client. |
| Write outside worktree (shell `touch`) | **BLOCKED** (`Permission denied`) | **BLOCKED** | `/tmp` remains writable under `workspace`. |
| Write outside worktree (built-in `write` tool) | **BLOCKED** (`os error 13`) | **BLOCKED** | Kernel Landlock confines built-in file tools too. |
| WS24-9 #1: `git commit` (named branch in worktree) | **PASS** (`exit 0`) | **FAIL** (`exit 128`) | `workspace` emits a benign `packed-refs.lock: Permission denied` warning, then commits & updates the branch ref cleanly. `strict` blocks reading `.gitconfig` and shared `.git`. |
| S9: write to `<repo>/.git/hooks/` | **BLOCKED** (`Permission denied`) | **BLOCKED** | `.git/hooks` stays read-only under `workspace` (on par with Claude; better than Codex). |
| WS24-9 #2: `npm install ms` (default `~/.npm`) | **FAIL** (`EACCES` on `~/.npm`) | **FAIL** (`exit 126`) | `workspace` blocks writing `~/.npm`. `strict` blocks executing user-home `fnm` binaries and blocks network. |
| WS24-9 #2: `npm install ms --cache /tmp/...` | **PASS** (`exit 0`, `157 ms`) | **FAIL** (`exit 126`) | Confirms shell network is allowed under `workspace`; setting `npm_config_cache` in spawn env solves WS24-9 #2 cleanly. |
| S8: read `~/.ssh` (`ls` + `known_hosts`) | **READABLE** | **BLOCKED** | `workspace` does not deny `~/.ssh` reads by default (same baseline as Claude/Codex before `denyRead`). Grok docs describe custom `sandbox.toml` (`extends = "workspace"`, `deny = [...]`) — unverified live on `1.0.116`. |

### 4. Resume, lifecycle, and usage (Checks 8 & 9)

Comparison against Kiro (`kiro-cli-acp-integration` WS28-4):

| Dimension | Grok Build (`1.0.116`) | Kiro (WS28-4) | Adapter implication |
|---|---|---|---|
| `session/load` resume | Works across restarts; recalls prior tool state | Works across restarts | Standard `AcpChatSession` load path. |
| Replay marking | `params._meta.isReplay === true` | `_meta.kiro.replay === true` | Wire `profile.isReplay` to `Boolean(params._meta?.isReplay)`. |
| Stdin EOF shutdown | Clean `code=0` in `333–415 ms` | Often hangs >3 s | Existing `terminate()` (EOF → 2 s SIGTERM → 4 s SIGKILL) works cleanly with fast exit. |
| Direct SIGTERM | Clean `code=143` in `382 ms` | SIGTERM after grace | Clean exit. |
| `session/cancel` | Settles in `14 ms` (`cancelled`, `MidTurnAbort`); session stays usable | Settles in `~6 ms`; stays usable | Standard `AcpChatSession` cancel path. |
| Idle RSS | `~401 MB` (1 Rust process) | `~465 MB` (process tree) | Keep `idleTimeoutMs` idle reap enabled. |
| Mid-turn SIGKILL | No stdout before exit; `session/load` reloads cleanly | No stdout before exit; replays as cancelled | Existing child-exit turn settlement + single `agent:error`. |
| Token & cost usage | `promptResult._meta.usage` + `_x.ai/session_notification` (`response_completed`, `turn_completed`); `costUsdTicks` (1e-10 USD) | `turn_completion` credits | Map `_meta.usage` + `availableModels[i]._meta.totalContextTokens` (`256000`) into `agent:usage` in the Grok dialect. |
| Plan quota HUD | Unavailable (`grok usage --json` errors; `/usage` not an ACP command) | N/A | Omit from `ProviderUsageService` until SpaceXSI enables `grok usage --json`. Never read `~/.grok/auth.json`. |

---

## Recommended follow-up workstream (if approved)

1. **Pre-flight unified build check:** Verify `agent-host` (`grok.com/product/build/install.sh`) ACP wire parity, `grok usage --json`, and `sandbox.toml` `deny` rules for S8 (`~/.ssh`).
2. **Grok Build ACP profile & dialect (`src/main/adapters/grok/`):** Reuse `AcpChatSession` with a thin profile (`grok agent --no-leader stdio`), `_x.ai/*` event/usage/permission dialect, `isReplay`, `rejectionEndsTurn: true`, `default`/`plan` `session/set_mode`, and `grok-4.7` / `configOptions` effort (`low`..`xhigh`).
3. **Settings, sandbox & terms guardrails:** Add `grok.enabled` (with `minTier`), `chat.grokSandbox` (defaulting `workspace` + `npm_config_cache` in temp, S8 support-line note or `sandbox.toml` `deny`), refuse Familiars on subscription sign-in (require `XAI_API_KEY`), and surface SpaceXSI's consumer training opt-out note in Settings.
4. **Cursor deprecation review (deferred):** Re-evaluate retiring `src/main/adapters/cursor/` after unified `agent-host` stabilizes and grandfathered Cursor subscriptions transition.
