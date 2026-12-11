---
title: 'Codebase Audit (2026-12): Claude Biases, Adapter Bugs & Security Follow-ups'
created: '2026-12-05T01:58:48.132Z'
updated: '2026-12-05T01:58:48.132Z'
---
Captured from a codebase audit on 2026-12-04 (at commit `151f08a5` on `ws48/async-wiki-kanban-io`). No intentional poisoning, backdoors, or malicious sabotage were found; this doc logs the actionable **Claude-first structural biases**, **adapter bugs**, **security hardening gaps**, and **minor guardrail follow-ups** for later triage.

Related: [[spec-codebase-hardening]]

---

## 1. Claude-First Biases & Adapter Parity Gaps

These stem from Claude Code being Kleron's original reference adapter rather than intentional bias, but they make non-Claude agents second-class out of the box.

- **System-prompt steers wired only in Claude**
  - `src/main/services/ClaudeStreamSession.ts` (lines 328–373) injects four steers via `--append-system-prompt`: `sessionSteer`, `getWorkspaceSteer()`, `delegatorGuidance()`, and `PREVIEW_GUIDANCE`.
  - `src/main/adapters/perTurnCliSession.ts` (Codex/Cursor, lines 124–130), `src/main/adapters/kiro/session.ts` (line 65), `src/main/adapters/antigravity/agySession.ts` (line 74), and `src/main/adapters/http-agentic/session.ts` (line 383) only inject `sessionSteer`. Non-Claude sessions do not receive multi-root workspace guidance, delegator-offload guidance, or preview self-verification guidance.
  - Note: `src/main/services/delegate/delegatorGuidance.ts` (lines 15–19) still carries a stale comment about sharing guidance with Antigravity from before the WS40 `agy acp` migration.
- **Delegate ladder "Suggest from catalog" prioritizes Claude CLI and omits other CLIs**
  - `src/main/services/delegate/router/suggestLadder.ts` (lines 33–59, 82) and `src/main/services/delegate/roster.ts` (lines 360–380) only consider `ollama`, `claudeCli`, `openrouter`, and `vercel-gateway` — never Codex, Cursor, or Antigravity CLIs even when installed.
  - When `claude` CLI is installed, `claude:haiku` / `claude:sonnet` / `claude:opus` are pushed at index `0` of `cheap` / `standard` / `strong` ahead of all price-sorted HTTP models. Because `selectRoute` (`src/shared/delegate/route.ts:565`) picks `found[0]`, an unedited suggested ladder routes every cloud tier to Claude CLI first.
- **Delegate model-ID hints favor Claude over Codex/Cursor**
  - `src/main/services/delegate/roster.ts` (lines 304, 350–354) and `src/main/services/delegate/modelIds.ts` (lines 74–85) advertise concrete aliases for Claude (`claude:haiku`, `claude:sonnet`, `claude:opus`), while `codex` and `cursor` fall through to `source: 'none'` (`"any model id its CLI accepts"`), leaving orchestrators without copy-pasteable IDs for them.
- **Legacy `'claude'` defaults and fallbacks**
  - `src/shared/settings/defaults.ts:176` (`chat.defaultModel: 'claude-sonnet'`), `src/main/familiar/squad/squadStatus.ts:173` (`DEFAULT_JOB_BRAND = 'claude'`), `src/main/services/AgentSessionService.ts:130,135`, and `src/main/services/executors/LocalAgentExecutor.ts:128-133` (unknown IDs fall back to `'claude'`).

---

## 2. Adapter Bugs & Catalog Drift

- **Cursor Plan mode is a silent no-op (runs full auto-edit)** — *Medium/High*
  - `src/shared/adapters/cursor.ts:48,50` declares `planFlow: 'native'` and `permissionModes: ['auto', 'plan']`, which suppresses Kleron's emulated `kleron_propose_plan` tool (`src/main/kleron-tools/gate.ts:213`) and emulated plan prompt (`src/renderer/src/composables/useChatSend.ts:393`).
  - However, `CursorExecSession.buildTurnArgs` (`src/main/adapters/cursor/session.ts:129-144`) never passes `--plan`, and `PerTurnCliSession.setPermissionMode` (`src/main/adapters/perTurnCliSession.ts:375`) is a no-op. Switching Cursor to Plan mode silently runs `-p --force --trust`.
- **HTTP-Agentic silently drops user-attached images** — *Medium*
  - `src/renderer/src/composables/useAgentConfig.ts:357` exposes `supportsVision: m.vision` for OpenRouter and Vercel AI Gateway models, so chat passes `imageBlocks` as the 3rd argument to `sendUser`.
  - `HttpAgenticSession.sendUser(conversationId: string, text: string)` (`src/main/adapters/http-agentic/session.ts:460-481`) ignores the 3rd parameter and never stores attached images on `ChatMessage` — even though `toOpenAiMessage` (`src/main/adapters/http-agentic/request.ts:146-162`) already serializes `ChatMessage.images`.
- **Asymmetric adapter capability declarations** — *Low/Medium*
  - `CODEX_ADAPTER` (`src/shared/adapters/codex.ts:19-27`) omits `sessionResume` and `liveSteer`, even though `CURSOR_ADAPTER` (`src/shared/adapters/cursor.ts:54-57`) declares both on the same `PerTurnCliSession` base.
  - `VERCEL_GATEWAY_ADAPTER` (`src/shared/adapters/vercelGateway.ts:15-25`) omits `sessionResume`, `liveSteer`, and `steerBetweenTools`, even though `OLLAMA_ADAPTER` and `OPENROUTER_ADAPTER` declare all three on the same `HttpAgenticSession`.
- **Stale regexes, missing models, and minor per-adapter bugs** — *Low*
  - `KNOWN_ORCHESTRATORS` (`src/main/services/delegate/router/orchestratorTier.ts:12-17`) matches `gpt-5` but not `gpt-6`, and classifies cost-sensitive `gpt-5.6-luna` as `strong`.
  - `PHASE1_AGENTS` (`src/renderer/src/composables/useAgentConfig.ts:140-152`) omits `gpt-6.1-sol` and `gpt-6-sol` for Codex even though both are in `src/shared/modelCapabilities.ts:69-100`.
  - `src/main/services/executors/LocalAgentExecutor.ts:168-174` strips `cursor-` from Cursor's Claude IDs (`cursor-opus-5.5` → `opus-5.5`), mismatching Cursor's actual `claude-opus-5-5` ID.
  - `src/main/services/CodexParserService.ts:251-253` reads `event.error?.message ?? 'Unknown error'` on `case 'error'` and ignores top-level `event.message` (unlike `src/main/services/delegate/codexRunner.ts:60-61`).
  - `src/main/adapters/cursor/session.ts:115,142` passes chat prompts via argv (`promptViaStdin = false`), risking OS argv length limits on large prompts/pins (unlike Codex and `cursorDelegateArgs`).
  - `src/main/services/executors/CodexCloudExecutor.ts:224` fallback `defaultResolveEnvId()` still reads stale key `'ouro.codexCloudEnvId'` instead of `'artifacts.codexCloudEnvId'` (masked in prod by `registryHost.ts:59`).

---

## 3. Security & Electron Hardening Gaps

Core Electron isolation (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, custom protocol jails, local MCP Origin/Host/token checks, `safeStorage` secrets) is solid. Remaining gaps:

- **Raw `ipcRenderer` exposed via `window.electron`** — *Medium*
  - `src/preload/index.ts:2,90` exposes `@electron-toolkit/preload`'s `electronAPI` directly alongside typed `window.api`, allowing any renderer XSS to bypass `window.api` and invoke arbitrary `ipcMain` channels.
  - Only `src/renderer/src/diagnostics/install.ts:122-123` uses `window.electron.ipcRenderer`; moving those calls onto `window.api` allows removing `window.electron` entirely.
- **Renderer CSP permits `script-src 'unsafe-inline'`** — *Medium*
  - `src/renderer/index.html:11-14` allows `'unsafe-inline'` in `script-src` solely for the inline theme bootstrap `<script>` at lines 15–38. Replace with a SHA-256 CSP hash or an external script file.
- **`will-navigate` does not block `file://` navigations in main/popout windows** — *Low/Medium*
  - `src/main/window/WindowManager.ts:96-109,338-342` and `src/main/window/PopoutWindowManager.ts:39-50,102-106` return `false` for non-`http(s):` URLs in `isHttpExternalNavigation`, leaving local `file://` navigations unblocked in windows with preload attached.
- **Symlink traversal & containment inconsistencies** — *Low/Medium (defense-in-depth)*
  - `checkWithinWorkspace` (`src/main/services/projectState.ts:459-474`) uses `path.resolve` without `realpath`, so symlinks inside a workspace pointing outside pass the check (unlike `confineRealPath` in `src/main/services/widgets/widgetPaths.ts` and `isRealPathWithinRoot` in `src/main/familiar/squad/hardLines.ts:251`).
  - `src/main/ipc/filesystemHandlers.ts:157-198` (`fs:readDirectory`, `fs:listAllFiles`, `fs:recentFiles`) and `src/main/ipc/editorOpenExternalIpc.ts:41-58` (`editor:openExternal`) bypass workspace containment.
- **Agent sandbox defaults & untrusted-repo checks** — *Low/Medium (IDE trust trade-offs)*
  - `src/shared/settings/defaults.ts:253` defaults `chat.codexSandbox` to `false` (`--dangerously-bypass-approvals-and-sandbox` in `src/main/adapters/codex/session.ts:29`).
  - `src/main/services/checks/index.ts:100-110` runs `.kleron/checks.json` commands via `spawn(command, { shell: true })` without a separate workspace-trust prompt for cloned repos.
- **Minor supply-chain, URL-validation & hygiene gaps** — *Low*
  - `scripts/fetch-piper.cjs:52-53` leaves macOS SHA-256 hashes blank (`''`), only warning instead of failing on macOS builds.
  - `.cursor/mcp.json` is tracked in git with a stale ephemeral loopback URL/token; should be untracked and gitignored.
  - `src/main/services/artifacts/ArtifactViewService.ts:195` validates `shell.openExternal` URLs with `/^https?:\/\//i` instead of `new URL(url)`.
  - `src/main/services/ProseConfigService.ts:759-762` fetches dragged web images via `net.fetch` without blocking loopback/private IPs (mitigated by size cap and image MIME/ext check).
  - `electron-builder.yml:65-72,95-97` still has pre-1.0 unsigned settings (`hardenedRuntime: false`, `notarize: false`, placeholder `https://example.com/auto-updates`).

---

## 4. Minor Guardrail & Hygiene Follow-Ups

- `packages/vite-plugin-source-map` (3 test files) is excluded from root `vitest.config.ts:17` and not covered by `tsconfig.node.json` / `tsconfig.web.json`, so CI neither typechecks nor tests it.
- `@electron-toolkit/tsconfig/tsconfig.json:17` sets `noImplicitAny: false` (inherited by Kleron's tsconfigs); consider explicitly overriding `noImplicitAny: true`.
- ~6–8 renderer IPC/async catch sites swallow errors without a comment or diagnostic log (`src/renderer/src/composables/useArtifactPanel.ts:72`, `src/renderer/src/composables/useKickoff.ts:198,582-583`, `src/renderer/src/stores/chat/streamIngest.ts:462`, `src/renderer/src/stores/chat/permissions.ts:476`, `src/renderer/src/composables/usePreview.ts:297`, `src/renderer/src/components/panels/MediaPanel.vue:470`).
- `src/main/ipc/lspHandlers.ts:273` discards the returned `fs.FSWatcher` handle for global `lsp.json` (not explicitly closed on `before-quit`).
- Remaining post-WS47/WS48 cleanup items: `src/main/familiar/squad/SquadMemory.ts` still uses sync FS calls (listed in WS48-3), 4 leftover `scripts/spike-*.mjs` probe scripts remain, and `src/renderer/src/stores/layout.ts` (2,642 LOC) is the largest remaining logic file.
