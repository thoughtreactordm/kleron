---
title: 'Explore: scriptc, Detached Spaces, and Headless Kleron CLI'
created: '2026-12-11T16:54:32.987Z'
updated: '2026-12-29T02:27:12.689Z'
---
# Explore: `scriptc`, Detached Spaces, and Headless Kleron CLI

**Status:** exploration, 2026-12-11. Desk research on `vercel-labs/scriptc` paired with an audit of Kleron's Electron and native surface area. Not scheduled for implementation yet — captured to revive when we design Detached Spaces (see [[spec-hub]] and `docs/plans/hub-layouts/BRIEF.md`).

**Research note · 28 December 2026.** Use [[charter-kleron-cloud]] §§2–3 and [[spec-hub]] H38–H48 for the current direction. Desktop bundles the CLI and runtime, with standalone execution also planned. The commands, compiler, native dependencies and distribution mechanisms below remain candidates. Test packaging against real workloads before choosing. A connection helper may exit while host jobs continue. Keep host credentials local and keep interactive traffic off Sync.

**Related docs:** [[spec-hub]], [[spec-kleron-remote]], [[spec-familiar-squad]], [[spec-codebase-hardening]]

---

## Summary / Verdict

1. **Do not use `scriptc` to replace Electron for the desktop shell.** `scriptc` compiles TypeScript to native machine code (C/LLVM, with an optional `quickjs-ng` fallback), replacing Node.js/V8 — it has no GUI, window manager, DOM, or browser engine. Pairing it with OS WebViews via C FFI would require rebuilding most of the desktop shell while losing or severely regressing Chromium-dependent features (especially Preview Mode's `WebContentsView` + CDP debugger and isolated custom-protocol sessions).
2. **Do evaluate `scriptc` for Detached Spaces and a standalone Kleron CLI.** Running a project's agents, terminals, watchers, checks, and Familiars on an SSH host (`nas.lan`), devcontainer, or always-on tailnet box requires a **single, zero-dependency, fast-starting native binary** — no Electron, no Chromium, and ideally no Node 24 + `node_modules` install on the remote machine. That sits directly in `scriptc`'s intended lane (pure TS + `node:fs`, `node:child_process`, `node:http`/`node:net`, `node:sqlite`), while keeping the desktop UI and Preview Mode in Electron.

---

## 1. Why `scriptc` Is Not an Electron Replacement

`scriptc` (`vercel-labs/scriptc`, `scriptc.dev`) parses and type-checks TypeScript via `tsc`, lowers it to a typed IR, and compiles to C/LLVM native binaries (or WASI). It supports a focused subset of Node APIs (`fs`, `fs.watch`, `path`, `process`, `child_process` with piped streams, `http`/`https`/`net`/`tls`, `crypto`, `zlib`, `fetch`, `node:sqlite`) plus C ABI interop via `--ffi ffi.json`. It **cannot** load Node-API (`.node`) addons and embeds `quickjs-ng` (`--dynamic`) for untyped/dynamic JS fallbacks.

Auditing Kleron's actual `electron` and native surface (~70 `from 'electron'` imports across `src/main` and `src/preload`, ~45 IPC modules) exposes three tiers of friction:

### Tier A — Chromium-specific blockers (no clean OS-WebView equivalent)

| Feature | Where in Kleron | Why OS WebViews hurt |
| --- | --- | --- |
| **Preview Mode (`WebContentsView` + CDP)** | `src/main/preview/PreviewViewHost.ts`, `cdp-wrappers.ts`, `InsightsBridge.ts` | Embeds a child `WebContentsView` and attaches `webContents.debugger` (CDP) for DOM snapshots, element picking, console/network capture, synthetic input, and screenshots. WKWebView (macOS) and WebKitGTK (Linux) do not speak CDP; recreating this means launching external Chromium with `--remote-debugging-port` or embedding CEF (which brings Chromium's footprint right back). |
| **Isolated protocols & session partitions** | `src/main/services/widgets/widgetProtocol.ts`, `src/main/services/artifacts/artifactProtocol.ts`, `ArtifactViewService.ts`, `webContentsPolicy.ts` | Uses `protocol.registerSchemesAsPrivileged`, per-feature Electron `session` partitions, and `webRequest` confinement for `kleron-widget://` and artifacts. Custom URL scheme security, CSP, and storage isolation behave inconsistently across WKWebView, WebView2, and WebKitGTK. |
| **Single-engine renderer consistency** | `Dockview`, `CodeMirror 6`, `xterm.js` (WebGL addon), Tailwind v4, `@nuxt/ui` v4 | Today the renderer targets one exact Chromium build (Electron 45). OS WebViews reintroduce three-engine drift, especially WebKitGTK on Linux (CSS, WebGL, font rendering). |

### Tier B — Native Node addons & runtime dependencies

| Dependency | Current role | `scriptc` impact |
| --- | --- | --- |
| `better-sqlite3` | `ChatDatabase.ts`, `routeLogDb.ts` | `.node` addon won't load. **Solvable:** migrate to Node's built-in `node:sqlite` (`DatabaseSync` / `StatementSync`), which `scriptc` supports. |
| `node-pty` | `src/main/terminal/TerminalManager.ts` | `.node` addon won't load. Needs C FFI over `openpty`/`forkpty` (POSIX) + ConPTY (Windows) or a helper binary. |
| `@biomejs/wasm-nodejs` | Formatting | Swap for spawning the native `biome` CLI binary (matching ripgrep, piper, whisper). |
| `chokidar` | `FileWatcherService.ts` | Port to `fs.watch` or native OS watcher FFI. |
| `typescript-language-server`, `@vue/language-server` | `LanguageServerManager.ts` | JS LSPs rely on Node / `ELECTRON_RUN_AS_NODE`; removing Electron still requires system Node or a bundled JS runtime. |
| Dynamic npm packages | `@modelcontextprotocol/sdk`, `@agentclientprotocol/sdk`, `zod`, `simple-git`, `js-yaml`, `smol-toml` | Loosely typed / dynamic JS paths may fail static lowering or fall back to `--dynamic` (`quickjs-ng`), eroding binary size and perf gains. |

### Tier C — Electron OS glue & IPC (solvable, high volume)

- ~45 IPC handler modules (`src/main/ipc/`) behind `typedIpc.ts` and `src/preload/ipc.ts` → would need a local HTTP/WebSocket or WebView `postMessage` RPC bridge.
- `safeStorage` (`SecretsService.ts` already abstracts `SecretCrypto`), `dialog`, `shell`, `clipboard`, `Notification`, `nativeTheme`, `powerMonitor`, `nativeImage`, `app.getPath`, and multi-window management (`WindowManager.ts`, `PopoutWindowManager.ts`) → C/Obj-C/Win32 FFI shims.
- Packaging & updates (`electron-builder`) → custom per-OS installers and updater.

> **Note:** If reducing desktop RAM/bundle footprint ever becomes a primary goal, **Tauri v2** already solves the native WebView host, OS dialogs/tray/plugins, installers, and auto-updater — though it still carries the exact same Preview Mode CDP and WebKitGTK renderer trade-offs.

---

## 2. Where `scriptc` *Does* Fit: Detached Spaces & Headless CLI

In `docs/plans/hub-layouts/BRIEF.md`, a **Detached Space** is a project or workspace whose agents, terminals, dev servers, and files live somewhere else — an SSH host on the LAN (e.g. `nas.lan`), a devcontainer, or a personal home server / VPS over Tailscale.

For that remote target, Electron is the wrong artifact. You want a **VS Code Remote Server-style single binary** (`kleron`) that desktop Kleron can copy over SSH (`~/.kleron/bin/kleron`) or install in a devcontainer image:
- No Chromium, no Electron, no Node >= 24 prerequisite, no `npm install` on the remote host.
- Fast startup for one-shot CLI invocations, CI checks, and agent hooks.
- Written in TypeScript sharing Kleron's actual domain services instead of maintaining a parallel Go/Rust rewrite of kanban, wiki, checks, and MCP logic.
- **Preview Mode stays great:** the remote daemon forwards dev server ports (e.g. `:1420`) back over the SSH/tailnet tunnel to the local Electron app, so Preview Mode keeps its full local `WebContentsView` + CDP inspector.

The only native FFI needed for a Linux/macOS Detached Space binary is a tiny POSIX `openpty`/`forkpty` C shim (~40 lines of C via `scriptc --ffi`) for remote terminals — no Windows ConPTY or GUI shell required for v1 detached hosts.

---

## 3. Proposed `kleron` CLI Surface

One binary covers three complementary modes, all operating on the same `.kleron/` repo data and services:

### Mode A — Detached Space & Always-On Daemon (`kleron serve`)

```bash
# Invoked automatically by desktop Kleron over SSH (zero open ports)
ssh nas.lan kleron serve --stdio --root /srv/media-api

# Always-on personal daemon on a home server / tailnet box
# (Local-first, Tailscale-only, never public — matches [[spec-kleron-remote]] D1/D2 & Golden Rule #3)
kleron serve --daemon --bind 127.0.0.1:4812
```

What `kleron serve` owns on the remote host:
- **Repo-local operations:** file read/write, ripgrep search, file watching, git status/diffs, and task worktrees without SSHFS latency.
- **Remote agent runs + MCP bridge:** spawns Claude Code / Codex / Cursor / ACP / HTTP agents next to the repo with an embedded `KleronMcpService`, forwarding `kleron_ask_user` and approval gates back to the desktop Hub's "Needs You" queue.
- **Survives laptop sleep:** active agents, dev servers, check runs, and **Familiar (Vivi)** scheduled runs (`src/main/familiar/scheduler.ts`) keep running when the desktop closes; reattaching replays live state and pending approvals.
- **Remote PTYs & port forwarding:** streams terminal sessions to xterm in desktop Kleron and tunnels remote dev server ports into local Preview Mode.

### Mode B — Scriptable Human & CI CLI

Works locally in any repo containing `.kleron/`, or against a remote space via `-s <space>`:

```bash
# Spaces & desktop handoff
kleron open [path]
kleron spaces list                                # Active, inactive, and detached spaces + live status
kleron spaces attach ssh://nas.lan/srv/media-api

# Kanban & Workstreams (KanbanService, WorkstreamService, TaskWorktreeService)
kleron board [--json]
kleron card create "Fix auth timeout" --ws ws43
kleron card start <id> --worktree                 # Move In Progress + create/bind git worktree
kleron card review <id>                           # Run checks & move to In Review

# Wiki (WikiService)
kleron wiki list
kleron wiki search "experience modes"
kleron wiki read spec-hub

# Checks — exact same `.kleron/checks.json` locally and in CI (CheckRunner)
kleron check [--json]

# Headless Agent Dispatch & Approvals (DelegateJobService, InteractionBroker)
kleron run <card-id> --agent claude               # Hand a kanban card off headlessly
kleron delegate "Audit IPC handlers" --brand codex
kleron inbox                                      # Pending ask_user / approval prompts across spaces
kleron approve <interaction-id>                   # Unblock a waiting agent from SSH or terminal
```

Running `kleron check` in CI is a notable secondary payoff: GitHub Actions executes the exact same `.kleron/checks.json` definitions and output parsers used by Kleron's `In Review` gate.

### Mode C — Standalone Agent Plumbing

```bash
# Expose repo kanban, wiki, workstream & check tools over stdio MCP to any external CLI agent
kleron mcp --stdio

# Fast-starting native hook binary replacing Node boot on every tool call (src/main/services/gateHook.ts)
kleron gate-hook
```

---

## 4. Architectural Prerequisites & Revival Spike Checklist

When we return to this for Detached Spaces, do these in order:

1. **Run a `scriptc coverage` spike (and benchmark alternatives)**
   Test compiling a vertical slice (`KanbanService` + `WikiService` + `CheckRunner` + `KleronMcpService`) with `scriptc`. Measure static coverage vs. `quickjs-ng` fallback, binary size, cold start, and cross-compile ergonomics — and compare directly against **`bun build --compile`** and **Node SEA** before locking the compiler choice.
2. **Extract an Electron-free core layer**
   Several services (`src/main/services/spaceRegistry.ts`, `SecretsService.ts`) are already Electron-free for Vitest. Consolidate pure domain services (`kanban`, `wiki`, `workstreams`, `checks`, `fileOps`, `delegate`, `mcp`, `adapters`, `familiar/scheduler`) behind injected paths/storage/secrets interfaces with zero `electron` imports.
3. **Move chat stream aggregation & persistence out of the renderer**
   Update from [[spec-kleron-remote]] R1-10. Main now saves reply and thinking text from the turn journal. Test richer tool and diff records, chat creation, queue draining and recovery without a renderer before treating the runtime as headless.
4. **Migrate SQLite to `node:sqlite`**
   Replace `better-sqlite3` in `ChatDatabase.ts` and `routeLogDb.ts` with `node:sqlite` (`DatabaseSync`) once Node/Electron and target compiler parity are verified, removing one native addon from both desktop and CLI builds.
5. **Define the Space Transport interface**
   Put one transport boundary between the desktop Hub/panels and a space's backend: in-process core for local spaces, RPC + event stream (over SSH `--stdio` or authenticated Tailscale HTTPS/SSE) for Detached Spaces.
6. **Build a minimal POSIX PTY C FFI shim** (if choosing `scriptc`)
   Wrap `openpty`/`forkpty` + resize/signal handling in a small C file linked via `--ffi` for Linux/macOS remote terminals.

---

## 5. Open Questions to Resolve When Reviving

- **Compiler choice at implementation time:** `scriptc` is experimental today; by the time Detached Spaces starts, re-evaluate `scriptc` vs. `bun build --compile` vs. Node SEA (or a thin Rust/Go host for PTYs if needed).
- **Convergence with [[spec-kleron-remote]]:** If a user runs `kleron serve --daemon` on an always-on tailnet machine, the phone PWA from [[spec-kleron-remote]] could talk directly to that daemon even while the user's laptop is closed — unifying Remote and Detached Spaces on one wire protocol.
- **Remote agent auth & secrets:** Detached hosts will often use the remote machine's own CLI logins (`claude`, `codex`, `cursor`) and env vars; decide whether Kleron ever forwards local BYO API keys over the tunnel or keeps remote secrets local to the remote host.
- **Remote LSPs:** Devcontainers and dev boxes usually have their own language toolchains (`node`, `rust-analyzer`, `pyright`); the detached daemon should prefer resolving project/host LSP binaries rather than bundling them.
- **Windows detached hosts:** Determine whether Detached Spaces v1 targets Linux/macOS hosts only (SSH servers + devcontainers) or also Windows-to-Windows LAN hosts (which would require ConPTY support in the remote daemon).
