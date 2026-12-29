---
title: 'Spec: Agent Sandboxing (native sandboxes and execution targets)'
created: '2026-10-31T04:22:19.274Z'
updated: '2026-12-29T02:26:24.945Z'
---
# Spec: Agent Sandboxing (native sandboxes and execution targets)

Workstream: proposed, not created. Card ids below are placeholders (`SBX-n`). The probe (SBX-1) is on the board as a triage suggestion.
Status: **draft 2026-10-31**, from a Q&A in chat. Not yet reviewed. Only SBX-1 is cut. **2026-11-29:** probe findings recorded in §8 (`sbx` from docs only). S8 added and accepted.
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
| S8 | **Anti-snooping by default (accepted 2026-11-29).** A sandboxed run gets a default read-deny list for secret stores (`~/.ssh`, cloud and package-registry credentials, keyrings, browser profiles, the agent CLIs' own credential files), on top of using the OS secret managers. Brands that can't deny reads say so in the per-brand support line. | No brand blocks these reads by default (§8 A2–A4). The user wants Kleron to actively enforce anti-snooping, not only stay out of the way. |
| S9 | **Kleron guards what Codex's sandbox can't (accepted 2026-11-29, built in WS11-10).** Sandboxed Codex keeps its git roots. Before each sandboxed turn, Kleron snapshots the **command keys** (keys git runs as commands: `core.fsmonitor`, `core.hooksPath`, `core.sshCommand`, `include*`, `credential.*`, filter, diff and merge drivers, `hook.*`, `alias.*`, `*.cmd`, …) in `<common>/config` and both `config.worktree` files, plus every file in `<common>/hooks`. After the turn, including a stopped or interrupted one, it restores just those keys and hook files and shows an in-app toast listing what it undid. Other keys stay, so upstream tracking and Kleron's own `extensions.worktreeConfig` survive. A deleted config file comes back whole (`src/main/git/gitConfigGuard.ts`). Mid-turn, all of Kleron's own git runs with `core.fsmonitor=false`, so the Git panel's polling can't fire a planted fsmonitor. **Residual:** a filter driver or `hook.*` key planted mid-turn could still run if Kleron's git touches a matching file before the turn ends. Pausing polling per checkout was weighed and dropped, because Kleron runs git from about 50 places. | The exposure comes from Kleron's own layout (worktrees inside the repo) and Kleron's own git polling, so Kleron owns the fix rather than giving up git in the sandbox. |
| S10 | **Claude prompts for unlisted hosts (accepted 2026-11-29).** No `strictAllowlist`. A `can_use_tool` request for `SandboxNetworkAccess` (`input.host`) shows as a permission card naming the host. **Auto mode never approves it on its own**, and a Familiar run denies it. An approval can be remembered per host for the session. | The user decides, case by case, without Kleron maintaining a domain list. |

## 4. Layer A: native sandboxes

### 4.1 Brands

| Brand | Mechanism | Notes |
|---|---|---|
| Claude | `sandbox.enabled`, `sandbox.filesystem.allowWrite`, `sandbox.network.allowedDomains`, `failIfUnavailable`, `allowUnsandboxedCommands: false` | Passed per run via `--settings` (inline JSON). Never written to the user's `~/.claude/settings.json` or the repo's `.claude/settings*.json`. Keys confirmed (§8 A1). Also `strictAllowlist` or a `SandboxNetworkAccess` handler (§7 Q7), `allowWrite` for package caches, `denyRead` for S8. |
| Codex | `--sandbox workspace-write` instead of `--dangerously-bypass-approvals-and-sandbox`, plus `-c sandbox_workspace_write.writable_roots=[…]` and `-c sandbox_workspace_write.network_access=…` | Revisits WS24-9 (§4.2). Already shipped as `chat.codexSandbox` (`-c sandbox_mode`). Git roots landed in WS11-10 (`codexGitWritableRoots`), which leaves `.git/hooks` and `.git/config` writable (§7 Q6). Read-deny for S8: unknown. |
| Cursor | **Unsupported** | `--sandbox enabled` exists, but `--force` voids it, and without `--force` print mode rejects every MCP call (§8 A4). `chat.cursorSandbox` was retired in WS11-10. Cursor is in maintenance mode. Grok users may move to Grok Build over ACP (WS11 probe card *Probe Grok Build (`grok`) as an ACP chat agent*). |
| Kiro | Kleron executes its client tools | `executionPolicy.ts` already confines roots. Shell has no OS sandbox. A bubblewrap wrapper is possible later but not proposed. |
| HTTP-agentic | Kleron executes its tools | Same as Kiro. |
| Antigravity | — | Excluded. |

### 4.2 Fixing the WS24-9 objections

- **Git writes outside the sandbox.** Resolved by the probe (§8). Claude opens the shared `.git` itself and keeps hooks and config read-only. Codex needs both `<repo>/.git` and `<repo>/.git/worktrees/<id>` as writable roots, which also opens hooks and config (§7 Q6).
- **Shell network is blocked.** Make it a setting. Default **on** for installs and fetches, with Claude's domain allowlist where the brand supports one. Codex's `network_access` is all-or-nothing. Either way, `npm install` also needs the npm cache (`~/.npm`) writable on both brands.

SBX-1 showed `git commit` in a worktree and `npm install` working under Claude and Codex, with the caveats above. Cursor can't be used (§4.1).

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
| Cursor | Yes (maintenance mode) | MCP URL via `KLERON_MCP_URL`, read by Kleron's `--plugin-dir` MCP plugin (mount Kleron's data dir). `--plugin-dir` hooks are needed for Familiar only. |
| Kiro | Phase 2 | Client-tool shell must run through the target (`docker exec … sh -c`). Fs writes are fine under same-path mounts once roots are confined. |
| HTTP-agentic | Phase 2 | Same as Kiro for `coreTools` shell. |
| Antigravity | No | Host language server |
| Delegates | Later | Follow the target for write-enabled delegates only |

### 5.4 Gate hooks in a target (Familiar only)

`shell-gate.cjs` needs a Node runtime and the gate URL. Options for Phase 3: write the hook dir under the mounted repo (`<repo>/.claude/worktrees/.gate/…`, gitignored) and run it with the target's `node`, and use `mcpUrlFor` for the callback. Until that ships, S6 keeps Familiar local.

### Execution on a persistent host

Under [[charter-kleron-cloud]] §3, the executing runtime resolves local roots, credentials, sandbox availability and effective gates for every entry point. A synced request or decision cannot grant machine permission. Keep the existing brand-specific refusal rules for unattended work. Exercise the same guard and cleanup paths without a renderer.

The runtime owns containment for the process tree. Disconnecting a client releases connection resources only. On explicit stop or failure, reap the intended descendants and reconcile guards before reuse. Test these cases separately in WS35-27 and WS16-33.

### 5.5 Process lifecycle

`docker exec -i` without a TTY doesn't reliably pass signals to the process inside. Killing the client can orphan the agent in the container. Options: run the CLI under `--init`/`tini`, or on stop, `docker exec <ctr> pkill -f <session marker>`. SBX-1 measures this.

### 5.6 Terminals

The Terminal panel can open a `docker exec -it <ctr> $SHELL` (or `ssh -t`) tab through node-pty when the active folder has a target. Cheap, and it makes the target visible. Phase 2.

## 6. Phases (placeholder cards)

- **SBX-1, probe** (WS11-10): **done 2026-11-29**, findings in §8. Two interim fixes landed with it on `ws11/cli-sandbox-flags`: Codex git roots for `chat.codexSandbox`, and the retired `chat.cursorSandbox`.
- **Phase 1: Layer A** (Claude and Codex only).
  - SBX-2 Claude native sandbox via `--settings`: `enabled`, `failIfUnavailable: true`, `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed`, the npm cache in `allowWrite`, and the S10 prompt for unlisted hosts (`SandboxNetworkAccess` handled in the permission path, never auto-approved).
  - SBX-3 Codex: fold `chat.codexSandbox` into `agents.sandbox.native`, add the npm cache, with the S9 guard (already built in WS11-10; SBX-3 carries it over to the new setting).
  - SBX-4 settings, modes, the per-brand support line, and the notifyError for a missing bubblewrap or socat (strings in §8 A5).
  - SBX-4b S8 read-deny list: Claude `denyRead`, and a probe of Codex for any equivalent.
- **Phase 2: Layer B core.** SBX-5 `ExecutionTarget` type and the `resolveSpawnTarget` wrapper, with the Claude spawn moved onto it. SBX-6 preflight. SBX-7 `mcpUrlFor` with the bridge listener and ssh `-R`. SBX-8 target picker per folder. SBX-9 terminal tabs. SBX-10 Kiro and HTTP-agentic shell routed through the target.
- **Phase 3.** SBX-11 gate hooks in targets, which unlocks Familiar on targets. SBX-12 write-enabled delegates follow the target.

## 7. Open questions

1. Where does a folder's target live: `.kleron-workspace.json` (portable, but it names your container), per-project settings, or local-only app state? Lean: local-only, keyed by folder path, because container names are machine-specific.
2. Should Layer A default on in Lite and Nimble (S1, §4.3), given the network default and the bubblewrap dependency on Linux?
3. Is `ssh` worth including in v1, or does it belong with [[spec-kleron-remote]]?
4. Should we have a "sandboxed" badge on the chat header or Agents panel row, so you can see which runs are bounded?
5. **WSL as a target kind?** On Windows, many repos and agent CLIs live inside a WSL distro, and Claude's own sandbox is WSL2-only. A `wsl` target (`wsl.exe -d <distro> --cd … --`) fits S3/S4, but breaks S2: `C:\repo` is `/mnt/c/repo` inside WSL, and a repo in the distro is `\\wsl.localhost\<distro>\…` from Windows. Allow a path-mapping exception (`wslpath` at the target boundary only), or keep WSL out of v1? Raised by [[spec-platform-integration]] §4.8.
6. ~~**Codex and writable `.git/hooks` / `.git/config`**~~ **Resolved as S9.** (from §8 A2). A sandboxed agent that can write `core.fsmonitor` gets code run outside the sandbox the next time Kleron's Git panel polls `git status`, and hooks run the next time you commit. Options: accept it, add a before-and-after guard that reverts changes, give sandboxed Codex no git (Kleron commits for it), or keep Claude as the sandboxed default in Lite and Nimble. Lean: the guard, plus Claude as the Lite/Nimble default.
7. ~~**Claude's network for unlisted hosts.**~~ **Resolved as S10.** Deny them (`strictAllowlist: true`, no UI), or prompt via the `SandboxNetworkAccess` request, which Auto mode must never approve on its own?

## 8. Probe findings (WS11-10 / SBX-1)

Run on 2026-11-29: CachyOS (Linux 7.3), claude 2.1.332, codex-cli 0.168.0 (host) and 0.172.0 (container), Cursor `agent` 2026.11.22-e9042b2, bubblewrap 0.13.1, socat 1.8.1.3, rootless Podman 6.2.1 (pasta), rootful Docker 29.10.1 with ufw active. Harness in `.claude/sbx-probe/` (gitignored): a throwaway repo with worktrees at `repo/.claude/worktrees/<id>`. The path contains a space ("Web Dev"). `claude-turn.mjs` drives one stream-json turn with `STREAM_INPUT_FLAGS` and auto-allows every `can_use_tool`. `signals.sh <engine> <ctr>…` runs check 10, and `docker-probe.sh` runs the Docker halves of checks 6, 8 and 10.

**Status:** checks 1–8 and 10 are answered on both engines. Check 9 (`sbx`) is answered **from docs only**: it isn't installed, though `/dev/kvm` is present.

### Layer A

**A1. Claude keys (check 1).** Confirmed against code.claude.com/docs/en/settings-reference. These keys have scope "Any file": `sandbox.enabled`, `sandbox.failIfUnavailable`, `sandbox.allowUnsandboxedCommands`, `sandbox.autoAllowBashIfSandboxed`, `sandbox.filesystem.allowWrite` / `denyWrite` / `denyRead` / `allowRead`, `sandbox.network.allowedDomains` / `deniedDomains`. Two keys are "User or managed" scope, yet `--settings` still applies them: `sandbox.network.strictAllowlist`, observed working, and `sandbox.filesystem.disabled`, not tested. `bwrapPath` and `socatPath` are **managed-only**, so Kleron can't point Claude at a bundled binary. Paths are plain (`/abs`, `~/x`). They don't use the `//` convention of permission rules. All of this applies per run through inline `--settings` JSON under `--input-format stream-json`, with no settings file touched. Unlisted domains (without `strictAllowlist`) arrive as a **`can_use_tool` control_request with `tool_name: "SandboxNetworkAccess"`, `input: {host}`**. Kleron's permission UI would surface that request, and Auto mode would approve it. So Kleron must either send `strictAllowlist: true` or handle that tool name explicitly. With `strictAllowlist`, curl to an unlisted host fails (exit 7) with no request.

**A2. Codex (check 2).** Verified with `codex sandbox -c …` (same policy engine, no model) and confirmed with full `codex exec --json` turns.
- Without extra roots: `git commit` fails with `Unable to create '<repo>/.git/worktrees/<id>/index.lock': Read-only file system`, and shell DNS fails (`Could not resolve host`).
- `writable_roots=["<repo>/.git"]` **is not enough.** Codex keeps the cwd's resolved gitdir `<repo>/.git/worktrees/<id>` read-only even inside a writable root, and the error is the same. `writable_roots=["<repo>/.git/worktrees/<id>"]` alone fails on the shared objects (`adding files failed`).
- **Working combination:** `writable_roots=["<repo>/.git","<repo>/.git/worktrees/<id>"]`. `git commit` and `git branch` succeed.
- **Caveat:** that also makes `<repo>/.git/hooks` and `.git/config` writable, so an agent can plant a hook that later runs unsandboxed. A writable root of `<repo>` itself keeps `<repo>/.git` read-only. Codex has no deny-subpath key that I found.
- `network_access=true`: `curl` works. **`npm install` still fails** with `EROFS … ~/.npm/_cacache`. It works when `~/.npm` is added to `writable_roots`, or with `--cache /tmp/…`, because `/tmp` is writable by default. `$TMPDIR` is unset inside the sandbox.
- Writes outside the cwd and the roots fail, as expected. `~/.ssh` **is readable**.
- Kleron's existing `codexChatSandboxArgs` already sends `sandbox_mode` and `approval_policy` via `-c`, so this extends it.

**A3. Claude (check 3).** With `enabled`, `failIfUnavailable`, `allowUnsandboxedCommands:false` and `autoAllowBashIfSandboxed`:
- `git commit` in a linked worktree **works with no `allowWrite` at all**. Claude opens up the shared `.git` itself, as documented. `.git/hooks` stays read-only **even with `allowWrite: ["<repo>/.git"]`**, which makes it safer than Codex.
- `npm install` fails with the same `EROFS ~/.npm` until `allowWrite: ["~/.npm"]` is added, then it works. The registry must also be in `allowedDomains`.
- Outside writes fail with `Read-only file system`. `~/.ssh` is readable unless `denyRead` is set.
- Read and Edit are not covered by the sandbox. They stay under permission rules and Kleron's prompts.

**A4. Cursor (check 4).** `agent --sandbox <enabled|disabled>` exists (2026.11.22-e9042b2). **`--force` silently voids it**: the event still reports `requestedSandboxPolicy: {type: TYPE_WORKSPACE_READWRITE, networkAccess: false}`, but outside writes, network and `~/.ssh` reads all succeed. Kleron's `chat.cursorSandbox` passes `-p --force --trust --sandbox enabled` (`src/main/adapters/cursor/session.ts:136`), **so that setting is a no-op today**. Without `--force`, the sandbox works:
- An outside write fails with `Permission denied`.
- Network goes through a proxy: example.com gets `CONNECT tunnel failed, response 403`, while the npm registry is let through.
- `git commit` in a worktree and `npm install` **both work** with no extra config, since Cursor adds the gitdir and a shared build cache itself.
- `~/.ssh` is readable.

I didn't find a domain-allowlist or extra-root flag in `--help`. Policies live in `~/.cursor/sandbox-policies/`.

**A5. Missing dependencies (check 5).** These are the exact strings Claude prints on stderr at startup. Exit code is 1, and stdout first gets `{"type":"result","subtype":"error_during_execution"}`.
- socat missing: `Error: sandbox required but unavailable: sandbox is enabled but dependencies are missing: socat not installed · install missing tools (e.g. apt install bubblewrap socat) or see https://code.claude.com/docs/en/sandboxing` followed by `Refusing to start without a working sandbox (see sandbox.failIfUnavailable).`
- bubblewrap and socat both missing: `… dependencies are missing: bubblewrap (bwrap) not installed, socat not installed · …`
- **Without `failIfUnavailable`**, Claude only warns and runs **unsandboxed**: `⚠ Sandbox disabled: … Commands will run WITHOUT sandboxing. Network and filesystem restrictions will NOT be enforced.` An outside write succeeded. So Kleron must always send `failIfUnavailable: true`.

The notifyError copy needs both packages. On Arch the names are `bubblewrap socat`. The CLI's hint is apt-only.

### Layer B

**B1. Stdio transport (checks 6 and 7, Podman).**
- **Claude:** `podman exec -i -w <cwd> -e HOME=… <ctr> claude <STREAM_INPUT_FLAGS> --model haiku` ran one full turn with Kleron's NDJSON framing: `system/init` with the same-path cwd, a `can_use_tool` answered by `control_response`, a Write and a Bash tool call, then `result`. The parsers need no changes.
- **Codex:** `codex exec --json … -` over `podman exec -i` emitted `thread.started`, `command_execution` and `turn.completed`.
- **`git commit` failed** in both, with `Author identity unknown`. S7 (no host home or env) also drops `~/.gitconfig`, so the env allowlist needs `GIT_AUTHOR_NAME`/`EMAIL` and `GIT_COMMITTER_NAME`/`EMAIL`, or the preflight checks `git config user.email` inside the container. With identity set, the commit succeeds.
- **UID mapping (rootless Podman):** every file written into the worktree and `.git` was owned by host uid 1000, both with `--userns=keep-id` (uid 1000 inside) and with the default (root inside, mapped to the host user). No file in the repo had any other owner, and there was no `dubious ownership` error. **Trap:** under `--userns=keep-id`, anything run as container root (`exec -u 0`) lands on the host as a **subuid (100000)**, which the host user can only delete through `podman unshare`. So under keep-id the agent must run as the default user, never `-u 0`.
- **Docker (rootful):** the same stream-json Claude turn and `codex exec --json` turn work over `docker exec -i -w <cwd>`. The difference is **ownership**. As container root (the default), the Write tool created `ctr.txt` **owned by root on the host**, and git then refused the repo: `fatal: detected dubious ownership in repository at '<worktree>'`. With `docker exec --user 1000:1000` (the host uid and gid), the file is owned by uid 1000 and `git commit` succeeds. So for Docker the wrapper must pass `--user $(id -u):$(id -g)`. The preflight should also check that `HOME` inside is writable by that uid. Rootless Podman needs neither (see above).

**B2. MCP reachability (check 8).** Rootless Podman 6.2 with pasta:
- `host.containers.internal` **and** `host.docker.internal` both resolve, with no `--add-host`, to `169.254.1.2`. That address maps to the host's LAN address, not to loopback. A listener on `127.0.0.1` is **unreachable**, and only a `0.0.0.0` listener answers, which would also expose it on the LAN and Tailscale. The pasta gateway mapping is off by default under Podman.
- **What works without moving the listener:** create the container with `--network pasta:--map-host-loopback,169.254.1.9 --add-host kleron-host:169.254.1.9`. The container then reaches Kleron's existing `127.0.0.1:<port>` bind, and the request arrives with `Host: kleron-host:<port>`. So the WS38-4 Host check must accept the target's alias, and no extra listener is needed.
- This is a container-creation option. Under S3 (Kleron attaches, doesn't create) the preflight has to detect it and tell the user.
- **Docker (rootful, default bridge):** without `--add-host`, `host.docker.internal` **doesn't resolve** (`Could not resolve host`). With `--add-host=host.docker.internal:host-gateway`, it resolves to `172.17.0.1`. But on this host **every** container-to-host connection **timed out**, whether to a `127.0.0.1`, `0.0.0.0` or `172.17.0.1` bind. The cause is that **ufw is active** (CachyOS ships it on): its default-deny incoming policy drops traffic arriving on `docker0`. Pasta isn't affected, because its traffic leaves from a host process, not a bridge.
  - A `172.17.0.1` bind is not reachable from the LAN address (refused), so the §5.2 extra bridge listener is safe to expose.
  - It still needs a firewall allow rule (e.g. `ufw allow in on docker0 to 172.17.0.1`), which Kleron can't add without root. **Verified:** with `ufw allow in on docker0 to 172.17.0.1` added, a container with `--add-host=host.docker.internal:host-gateway` reaches a `172.17.0.1:<port>` listener (it sends `Host: host.docker.internal:<port>`). A `127.0.0.1` listener stays unreachable, and the `172.17.0.1` listener stays unreachable from the LAN address.
  - The preflight must tell "name doesn't resolve" (missing `--add-host`) apart from "connect times out" (host firewall), and give a distinct remedy for each.

**B3. `sbx` (check 9), from docs.docker.com, not run.**
- `sbx exec [-i] [-t] [-w dir] [-e K=V] [-u user] SANDBOX CMD…`. `-i` keeps stdin open, so stream-json piping should work through `exec`. `sbx run` starts the agent itself.
- The workspace is shared by filesystem passthrough "at the same absolute path as on your host", which satisfies S2.
- Host services: the sandbox proxy rewrites `host.docker.internal` to `localhost`. Each port needs `sbx policy allow network localhost:<port>`, and new accounts default to deny-all. Kleron's MCP port is random (`listen(0)`), so this means a per-session policy rule or a fixed port. Whether the original `Host` header survives the rewrite is unknown.
- Linux: Docker supports Ubuntu 24.04+ only, needs KVM, and needs `sbx login` with Docker OAuth. On Arch it's AUR-only (`docker-sbx`).

**B4. Signals (check 10, Podman).** `signals.sh` kills the `podman exec -i` client and counts the marked process inside. The results were identical with and without `--init`:

| Kill | Process reading stdin | Process not reading stdin |
|---|---|---|
| SIGTERM | dies | dies (Podman's sig-proxy forwards it) |
| SIGKILL | dies (stdin EOF) | **orphaned** |

Stream-json Claude reads stdin for its whole life, so it ends on EOF. `codex exec … -` reads the prompt and then stops reading, so a SIGKILLed client **orphans Codex**. Stop must SIGTERM the client first. After a hard kill, it needs a `exec <ctr> pkill -f <marker>` sweep. `--init` doesn't help with orphans, because they are reparented to the exec session, not to PID 1.

**Docker is worse:** `docker exec` **doesn't forward SIGTERM**. Results were identical with and without `--init`:

| Kill | Process reading stdin | Process not reading stdin |
|---|---|---|
| SIGTERM | dies (stdin EOF) | **orphaned** |
| SIGKILL | dies (stdin EOF) | **orphaned** |

So on Docker the only thing that ends the agent is stdin EOF. Stream-json Claude survives this, but Codex (and any agent mid-tool, whose child processes don't read stdin) is orphaned however the client dies. The marker sweep (`docker exec <ctr> pkill -f <marker>`) is **required** on Docker, not a fallback. The marker can be passed as an env var or argv tag on the wrapped command.

### What this changes in §3–§5

- §4.1 Cursor: **supported** with `--sandbox enabled`, **but only without `--force`**. In print mode without `--force`, Cursor still ran the commands, so `--force` isn't needed for non-interactive runs inside the sandbox. Confirm before SBX-3. The current `chat.cursorSandbox` is broken (see A4) and should be fixed regardless of this workstream.
- §4.2: Claude needs no `.git` root, only `~/.npm` (or whatever package-manager caches) in `allowWrite`. Codex needs **two** roots, plus the npm cache, and accepts writable hooks. It's worth weighing whether Codex's hooks exposure is acceptable in Lite and Nimble.
- §4.3: the `failIfUnavailable: true` rule is confirmed as mandatory, and the error strings above are the notifyError source. The network setting for Claude must pair with `strictAllowlist: true`, or Kleron must answer `SandboxNetworkAccess` requests itself.
- No brand blocks reading `~/.ssh` or other dotfiles by default. Claude can (`denyRead`). §1's "reading `~/.ssh`" motivation needs an explicit deny list.
- §5.2 Podman: no extra listener is needed if the target maps host loopback. The Host allowlist is the real change. Docker: the bridge listener is right, but it also runs into the host firewall, so the preflight has to say so.
- §5.1 wrapper: Docker needs `--user <host uid>:<gid>`, or worktree files become root-owned and git refuses the repo. Rootless Podman doesn't need it. Every engine needs git identity in the env allowlist.
- §5.5: SIGTERM first, then a marker sweep. On Docker the sweep is mandatory, because SIGTERM isn't forwarded. `--init` isn't the fix.
