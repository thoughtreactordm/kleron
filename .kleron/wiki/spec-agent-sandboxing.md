---
title: 'Spec: Agent Sandboxing (native sandboxes and execution targets)'
created: '2026-10-31T04:22:19.274Z'
updated: '2026-10-31T04:22:19.274Z'
---
# Spec: Agent Sandboxing (native sandboxes and execution targets)

Workstream: proposed, not created. Card ids below are placeholders (`SBX-n`). The probe (SBX-1) is on the board as a triage suggestion.
Status: **draft 2026-10-31**, from a Q&A in chat. Not yet reviewed. Only SBX-1 is cut.
**2026-11-16:** [[spec-hub]] H40 supersedes Layer B's `ExecutionTarget` (§5.1, S4). Execution targets become a `SpaceHost` per space, whose spawn wraps docker, `sbx` or a devcontainer. SSH is covered by Detached Spaces (spec-hub H38), which answers open question 3. Layer A is unaffected.

## 1. Why

Kleron runs every agent CLI directly on the host, with the user's full environment and filesystem. The forced worktree bounds *where edits land*, but it doesn't stop a shell command from reading `~/.ssh`, deleting files outside the repo, or reaching the network.

By late 2026 there are four common ways to bound an agent. Heaviest last:

| Tier | Examples | Isolation | Cost |
|---|---|---|---|
| Agent's own sandbox | Claude Code `sandbox.*` (bubblewrap on Linux, Seatbelt on macOS, WSL2 only on Windows), Codex `--sandbox` (Landlock + seccomp / Seatbelt) | Shared kernel; quality depends on the CLI | ~free |
| Container | devcontainers, rootless Podman/Docker wrappers | Shared kernel | Low |
| MicroVM | Docker Sandboxes (`sbx`, formerly `docker sandbox`), E2B, Kata, Modal | Own kernel | Boot time, RAM |
| Cloud agent | Claude `--bg`, `codex cloud exec` | Remote | Already modelled in `src/shared/executors/remote.ts` |

This spec covers the first three, in two layers:

- **Layer A: native sandboxes.** Turn on each CLI's own sandbox where it has one.
- **Layer B: execution targets.** Run the agent process inside a container or microVM (or over SSH) and talk to it over the same stdio transport as today.

It is local-first and optional (Golden Rule 3). Kleron doesn't create or manage containers in v1. You point it at one you already run, or at `sbx`, which manages its own.

## 2. What exists today

Surveyed 2026-10-31 on `0-27-0/integration`.

| Piece | Where | Notes |
|---|---|---|
| Spawn resolver | `resolveSpawnTarget(command, args)` in `src/main/platform/executable.ts:335` | Today it only resolves Windows `.cmd` shims. It's the natural seam for wrapping a command in `docker exec` / `sbx` / `ssh`. |
| Claude spawn | `src/main/services/ClaudeStreamSession.ts:362` | `spawn('claude', …)` is hardcoded and **skips** `resolveSpawnTarget`. |
| Codex / Cursor spawn | `src/main/adapters/perTurnCliSession.ts:240` | Go through `resolveSpawnTarget`. |
| Kiro spawn | `spawnKiroProcess`, `src/main/adapters/kiro/kiroProcess.ts:53` | Goes through `resolveSpawnTarget`. |
| Delegate spawns | `src/main/services/delegate/runners.ts` (`claude`, `agent`, Codex) | Separate spawn sites. Codex delegates already run with a read-only sandbox. |
| Transports | Claude stream-json, Codex/Cursor JSON lines, Kiro ACP JSON-RPC, all over **stdio** | Stdio passes through `docker exec -i` / `ssh` unchanged, so the parsers need no changes. |
| Antigravity | `AntigravityServerManager.ts` | Host language server found by an `ss` port scan. **Out of scope.** |
| Kleron MCP | `KleronMcpService.ts:337`: `server.listen(0, '127.0.0.1')` | URL is `http://127.0.0.1:<port>/mcp/<token>`. The token is the path and the bearer. A container can't reach host loopback. |
| Gate hooks | `src/main/services/gateHook.ts` | Writes `shell-gate.cjs` to `userData`, runs it with `process.execPath` + `ELECTRON_RUN_AS_NODE`, calls back to `127.0.0.1`. None of that exists inside a container. |
| Kiro client tools | `src/main/adapters/kiro/clientTools.ts:197,242` | Kleron does Kiro's fs writes and **runs its shell commands on the host**. They would escape a containerised Kiro. |
| HTTP-agentic shell tool | `src/main/adapters/http-agentic/tools/coreTools.ts:377` | Same problem: host shell. |
| Worktrees | `<repo>/.claude/worktrees/<id>` (`src/main/git/WorktreeService.ts:126`, `src/main/familiar/worktree.ts`) | They live **inside** the repo, so one same-path mount of the repo covers the worktree and the shared `.git`. |
| Env | `buildAgentSpawnEnv()` in `src/main/platform/environment.ts:148` | Copies all of `process.env`, strips `ANTHROPIC_AUTH_TOKEN`. |
| Prior decision | [[spec-experience-modes]] WS24-9 | Sandboxed Codex (`--sandbox workspace-write`) was **rejected**: git in a worktree writes outside the sandbox (the shared `.git` is outside the worktree cwd), and shell network is blocked. Layer A must fix both or it's dead on arrival (§4.2). |
| Familiar's stance | [[spec-familiar]] §14.1 | "The sandbox is not the gate." Hooks and ACP permission stay the enforcement path. This spec doesn't change that. |

## 3. Decisions (proposed, need review)

| # | Decision | Rationale |
|---|---|---|
| S1 | **Two layers, shipped in order.** Layer A first, then Layer B. | A gets most solo developers most of the benefit with no infrastructure. |
| S2 | **Same-path mounts only.** A target mounts the repo at the same absolute path it has on the host. | No path translation in cwd, worktrees, diffs or chat file refs. Docker Sandboxes already mounts this way. |
| S3 | **Kleron attaches, it doesn't orchestrate.** v1 targets are an existing container (`docker`/`podman exec`), a devcontainer (`devcontainer exec --workspace-folder`), `sbx`, or an SSH host. No image building, compose files or lifecycle UI. | Container management is a product of its own. Leave it at the edge. |
| S4 | **One seam.** Every agent spawn goes through `resolveSpawnTarget`, which gains an optional execution target. Claude's spawn moves onto it first. | DRY. Today Claude is the one exception. |
| S5 | **Capability, not best effort.** Each brand declares which targets it supports. A brand that can't be kept inside a target refuses it with a clear error rather than half-running on the host. | Kiro and HTTP-agentic shell tools would otherwise escape silently. |
| S6 | **The gate stays authoritative.** Familiar runs only on targets where the gate path works (hooks reach Kleron, ACP permission is answered). Until then, Familiar stays local. | [[spec-familiar]] D18/§14.1. A sandbox is defence in depth, not a substitute. |
| S7 | **No credential passthrough by default.** The host env isn't forwarded into a target. Only an allowlist goes in (`docker exec -e …`), and `~/.claude`, `~/.codex` etc. aren't mounted. The agent logs in inside the target, or you add API-key env vars to the allowlist. | Mounting your credential dirs into the box undoes much of the point. |

## 4. Layer A: native sandboxes

### 4.1 Brands

| Brand | Mechanism | Notes |
|---|---|---|
| Claude | `sandbox.enabled`, `sandbox.filesystem.allowWrite`, `sandbox.network.allowedDomains`, `failIfUnavailable`, `allowUnsandboxedCommands: false` | Passed per run via `--settings` (inline JSON). Never written to the user's `~/.claude/settings.json` or the repo's `.claude/settings*.json`. Exact keys to confirm against code.claude.com/docs/en/settings#sandbox-settings in SBX-1. |
| Codex | `--sandbox workspace-write` instead of `--dangerously-bypass-approvals-and-sandbox`, plus `-c sandbox_workspace_write.writable_roots=[…]` and `-c sandbox_workspace_write.network_access=…` | Revisits WS24-9 (§4.2). |
| Cursor | Unknown | SBX-1 checks whether the Cursor CLI has a sandbox flag. If not, Cursor is unsupported in Layer A. |
| Kiro | Kleron executes its client tools | `executionPolicy.ts` already confines roots. Shell has no OS sandbox. A bubblewrap wrapper is possible later but not proposed. |
| HTTP-agentic | Kleron executes its tools | Same as Kiro. |
| Antigravity | — | Excluded. |

### 4.2 Fixing the WS24-9 objections

- **Git writes outside the sandbox.** A worktree's `.git` is a file that points to `<repo>/.git/worktrees/<id>`. Add `<repo>/.git` to the writable roots (Codex `writable_roots`, Claude `allowWrite`). The repo's working tree stays read-only to a worktree-bound run.
- **Shell network is blocked.** Make it a setting. Default **on** for installs and fetches, with Claude's domain allowlist where the brand supports one. Codex's `network_access` is all-or-nothing.

SBX-1 must show `git commit` in a worktree and `npm install` both working under each brand's sandbox before Layer A is cut.

### 4.3 Settings and modes

- `agents.sandbox.native: boolean`. Proposed default: off in Advanced (today's behaviour), on in Lite and Nimble. Tier: `{ values: { lite: true, nimble: true } }`. Needs a Tier decisions entry in [[spec-experience-modes]].
- `agents.sandbox.network: 'allow' | 'deny'`. Tier: `'ungated' // sub-setting of agents.sandbox.native`.
- Wired into the Agents settings tab, with a per-brand "supported / not supported" line.
- When the sandbox can't start (e.g. bubblewrap missing on Linux), the run **fails** with a `notifyError` that names the package to install. It doesn't silently continue unsandboxed (Claude `failIfUnavailable: true`).

## 5. Layer B: execution targets

### 5.1 Model

```ts
// src/shared/executionTarget.ts (proposed)
type ExecutionTarget =
  | { kind: 'local' }
  | { kind: 'container'; engine: 'docker' | 'podman'; container: string }
  | { kind: 'devcontainer'; workspaceFolder: string }
  | { kind: 'sbx'; sandbox?: string }
  | { kind: 'ssh'; host: string }
```

- Chosen **per workspace folder** (it follows the active repo, like the terminal and Preview, see [[preview-follows-active-repo]]). Where it's stored is an open question (§7).
- `resolveSpawnTarget(command, args, target?)` wraps the command. For example, `docker exec -i -w <cwd> -e K=V… <ctr> claude <args>`.
- Before a spawn, a preflight checks that the target is running, the repo is mounted at the same path (`test -d <cwd>` inside), and the CLI is installed. Each failure gets an actionable `notifyError` (Start container, Copy command, Open settings).

### 5.2 MCP reachability

The MCP URL becomes a function of the target, `mcpUrlFor(target)`:

- **docker / podman:** an extra listener on the bridge gateway (e.g. `docker0`), and the agent gets `host.docker.internal` / `host.containers.internal`. On Linux Docker that name only exists if the container was created with `--add-host=host.docker.internal:host-gateway`. The preflight detects that and says so.
- **sbx:** unknown. SBX-1 checks whether its network proxy allows the host gateway.
- **ssh:** `ssh -R <port>:127.0.0.1:<port>`, so the remote side sees loopback.

The per-session token keeps auth unchanged. The extra listener binds only while a target session is live.

Since WS38-4 the bridge answers 403 to any request whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>` (`KleronMcpService.ts`). A container reaching it as `host.docker.internal` or `host.containers.internal` sends that name as its `Host`, so the extra listener needs its own Host allowlist, or the check has to accept the target's gateway name. The `ssh -R` route is unaffected, because the remote side sees loopback.

### 5.3 Brand support

| Brand | Target support | What it needs |
|---|---|---|
| Claude | Yes | S4 spawn move, MCP URL |
| Codex | Yes | MCP URL. Gate hooks are needed for Familiar only. |
| Cursor | Yes | MCP URL via `KLERON_MCP_URL`, read by Kleron's `--plugin-dir` MCP plugin (mount Kleron's data dir). `--plugin-dir` hooks are needed for Familiar only. |
| Kiro | Phase 2 | Client-tool shell must run through the target (`docker exec … sh -c`). Fs writes are fine under same-path mounts once roots are confined. |
| HTTP-agentic | Phase 2 | Same as Kiro for `coreTools` shell. |
| Antigravity | No | Host language server |
| Delegates | Later | Follow the target for write-enabled delegates only |

### 5.4 Gate hooks in a target (Familiar only)

`shell-gate.cjs` needs a Node runtime and the gate URL. Options for Phase 3: write the hook dir under the mounted repo (`<repo>/.claude/worktrees/.gate/…`, gitignored) and run it with the target's `node`, and use `mcpUrlFor` for the callback. Until that ships, S6 keeps Familiar local.

### 5.5 Process lifecycle

`docker exec -i` without a TTY doesn't reliably pass signals to the process inside. Killing the client can orphan the agent in the container. Options: run the CLI under `--init`/`tini`, or on stop, `docker exec <ctr> pkill -f <session marker>`. SBX-1 measures this.

### 5.6 Terminals

The Terminal panel can open a `docker exec -it <ctr> $SHELL` (or `ssh -t`) tab through node-pty when the active folder has a target. Cheap, and it makes the target visible. Phase 2.

## 6. Phases (placeholder cards)

- **SBX-1, probe** (cut, triage). Proves the transport and the native-sandbox fixes before any runtime card. It must lock §4.1 keys, §4.2, §5.2 per engine, sbx stdio, and §5.5.
- **Phase 1: Layer A.** SBX-2 Claude native sandbox via `--settings`. SBX-3 Codex `workspace-write` with `.git` writable roots. SBX-4 settings, modes and notifyError on unavailable.
- **Phase 2: Layer B core.** SBX-5 `ExecutionTarget` type and the `resolveSpawnTarget` wrapper, with the Claude spawn moved onto it. SBX-6 preflight. SBX-7 `mcpUrlFor` with the bridge listener and ssh `-R`. SBX-8 target picker per folder. SBX-9 terminal tabs. SBX-10 Kiro and HTTP-agentic shell routed through the target.
- **Phase 3.** SBX-11 gate hooks in targets, which unlocks Familiar on targets. SBX-12 write-enabled delegates follow the target.

## 7. Open questions

1. Where does a folder's target live: `.kleron-workspace.json` (portable, but it names your container), per-project settings, or local-only app state? Lean: local-only, keyed by folder path, because container names are machine-specific.
2. Should Layer A default on in Lite and Nimble (S1, §4.3), given the network default and the bubblewrap dependency on Linux?
3. Is `ssh` worth including in v1, or does it belong with [[spec-kleron-remote]]?
4. Should we have a "sandboxed" badge on the chat header or Agents panel row, so you can see which runs are bounded?
5. **WSL as a target kind?** On Windows, many repos and agent CLIs live inside a WSL distro, and Claude's own sandbox is WSL2-only. A `wsl` target (`wsl.exe -d <distro> --cd … --`) fits S3/S4, but breaks S2: `C:\repo` is `/mnt/c/repo` inside WSL, and a repo in the distro is `\\wsl.localhost\<distro>\…` from Windows. Allow a path-mapping exception (`wslpath` at the target boundary only), or keep WSL out of v1? Raised by [[spec-platform-integration]] §4.8.
