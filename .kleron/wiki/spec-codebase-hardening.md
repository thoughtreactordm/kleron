---
title: 'Spec: Codebase Hardening (Modularity, Performance, Accessibility & Hygiene)'
created: '2026-12-01T02:57:04.223Z'
updated: '2026-12-01T03:16:50.746Z'
---
# Spec: Codebase Hardening (Modularity, Performance, Accessibility & Hygiene)

**Status:** carded, 2026-12-01. Decisions `D1`–`D10` were locked 2026-11-30. Workstreams **WS46** (Hygiene), **WS47** (Modularity & Typed IPC), **WS48** (Performance) and **WS49** (Accessibility) hold 26 cards. Each stream lands on `ws4N/integration`, cut from `0-28-4/integration`. §5 maps each placeholder to its card id.
**Source:** full read-only audit of the 273K-LOC codebase across Golden Rules #1–#3, modularity, performance, and accessibility, reconciled against all 96 non-done board cards and 63 wiki docs (notably [[accessibility-audit-2026-11]], [[spec-settings-collections]], [[spec-wiki-absorbs-prose]], [[spec-familiar-squad]], and `WS25-22`).

---

## 1. Why & Scope

Kleron has grown fast (1,134 production files, ~273K LOC; 484 test files, ~105K LOC) while maintaining strong baseline discipline on TypeScript strictness, Nuxt UI adoption, theme tokens, and local-first architecture. Underneath that surface, four systemic pressures are slowing development and degrading UX:

1. **Dead-code drag & leaky guardrails**: Retired Familiar v1 (WS31, ~22K LOC) is still compiled, exposed on IPC/MCP, and pulled into Squad's runtime import graph by a single error class; `audit:colours` fails on Vue slot shorthand `#add-row`; `audit:typography` is unwired from lint; `tsconfig.web.json` leaks into `src/main/`.
2. **Modularity & coupling gravity**: 19 production files exceed 1,000 LOC (`RunEngine.ts` 7,745, `stores/chat.ts` 4,730, `stores/layout.ts` 2,584, `StreamParserService.ts` 2,291, `delegate/runners.ts` 2,218, `preload/index.ts` 2,122, `PreviewSessionManager.ts` 2,058); a 36-file runtime circular dependency SCC binds `src/main/`; 13 circular cycles bind Pinia stores; and the 479-method IPC bridge is manually mirrored in 3 places with 0 preload tests.
3. **Boot & runtime performance leaks**: 8.07 MB of full Iconify JSON loads eagerly at boot; `PanelHost.vue` statically imports all 18 panels (0 `defineAsyncComponent` boundaries); Shiki loads all 33 grammars upfront; 352 sync `fs.*Sync`/`execFileSync` calls include hot IPC handlers; HTTP/ACP adapters stream unbatched per-token IPC; hidden warm spaces keep WebGL contexts and 1s timers alive.
4. **Accessibility behind visual polish**: The Nov 2026 WCAG 2.2 AA audit ([[accessibility-audit-2026-11]]) was never carded, and newer surfaces added more gaps (`BrutalOverlay`, `AgentMessage` hover-only actions, `.code-copy-btn` `tabindex="-1"`, `ChatPermissionPrompt`, 57+ unnamed icon buttons, Space mode lacking `<main>`/`<h1>`, unguarded animations).

### Non-Goals (Explicit Exclusions)
- **No refactoring of Prose panel files** (`ProsePanel.vue`, `ProseNavigator.vue`, `ProseToolbar.vue`, `ProseConfigService.ts`, `ProseProperties.vue`) — [[spec-wiki-absorbs-prose]] (WS36) retires the Prose panel.
- **No parallel edits to WS45-owned Settings collection tabs** (`SettingsRouting.vue`, `SettingsProviders*`, `SettingsOllamaModels.vue`, `SettingsLanguageServers*`, `SettingsStorage*`, `SettingsWidgets*`) until `ws45/integration` merges.
- **No feature changes or UX redesigns** outside targeted a11y fixes (keyboard operation, focus rings, contrast, ARIA, dialog semantics) and replacing raw HTML controls with Nuxt UI equivalents.
- **No rewrite of `KanbanBoard` hidden-mount gating** — already diagnosed and carded in `WS25-22` (we coordinate with and build alongside it).

---

## 2. Board & Wiki Reconciliation (Overlap Map)

Reconciled against all 96 non-done board cards and 63 wiki docs on 2026-11-30:

| Existing Item | Status | Overlap With Audit | Coordination Rule |
|---|---|---|---|
| **WS45** (`Settings Collections`, `ws45/integration`) | 14 cards in-review / todo | Rewriting collection settings tabs (`SettingsRouting`, `Providers`, `Ollama`, `LSP`, `Storage`, `Widgets`); `SettingsOllamaModels.vue:24` (`#add-row`) trips `audit:colours` | **Fix `audit-colours.mjs` immediately** (unblocks WS45 lint). **Sequence `settingModel(key)` and settings switch labels after WS45 merges** (flat non-WS45 tabs may migrate first if needed). |
| **WS36** (`Wiki absorbs Prose`, [[spec-wiki-absorbs-prose]]) | 15 cards in backlog | Deletes `ProsePanel.vue`, `ProseNavigator.vue`, `ProseToolbar.vue`, `ProseConfigService.ts` | **Skip Prose files entirely.** Keep Wiki improvements (`WikiService.ts` async I/O, `markdownWikilink.ts` unification) because Wiki survives WS36. |
| **WS37** (`Familiar Squad`, [[spec-familiar-squad]]) | P1 (`WS37-16`) & P2 (`WS37-27`) acceptance **done** | Familiar v1 (WS31) is retired; `index.ts:238` already deletes its data, but ~22K LOC of WS31 code remains in tree | **Delete WS31 in Wave 1** (`D2`) after moving `DirtyWorktreeError` out of `RunEngine.ts`. |
| **WS32-9** (`Telegram adapter`) | Backlog | `settings/defaults.ts:397-401` and `ChatConnector` interface anticipate Telegram | **Drop dead `familiar.connector.telegram.*` settings keys now; keep `ChatConnector` interface** (`D2`). |
| **WS43** (`Spec-to-ship Kanban`, `ws43/integration`) | 1 in-progress, 11 todo | Touches `WikiService.ts`, `KanbanService.ts`, `KanbanCardEditor.vue`, `SquadHost.ts`, `kleron-tools/kanban.ts` | **Serialize**: land `SquadHost.ts` decomposition and `WikiService`/`KanbanService` async-I/O conversions after WS43 v1 merges (or rebase cleanly on `ws43/integration`). |
| **WS25-22** (`Boot perf: hidden Kanban mount + ~400 ms task`) | Todo | Directly complements Iconify / `PanelHost` async / Shiki / main-boot work | **Keep WS25-22 intact** and sequence alongside Stream C; `perfSpan` from WS25-22 validates boot gains. |
| **[[accessibility-audit-2026-11]]** | Wiki audit only, **0 cards cut** | 15 ranked WCAG 2.2 AA findings from Nov 2026 + Playwright/axe scripts in `/tmp/a11y-audit/` | **Fold completely into Stream D** (`D8`) so there is one canonical accessibility spec and card set. |
| **WS26-9** (`Audit diagnostics coverage`) | Todo | Broader log-line coverage audit | **Keep separate.** Stream A only fixes concrete rule violations (18 uncommented `.catch(() => {})`, 8 unguarded `void window.api.*`, 2 bare `console.*`). |
| **WS10-17 / WS10-18** (`Rewind`, `Queue bar bug`) | Todo | Touch `stores/chat.ts` | Do not run concurrently with the `stores/chat.ts` decomposition card (`B5`). |

---

## 3. Locked Decisions (`D1`–`D10`)

| # | Area | Locked Decision |
|---|---|---|
| **D1** | Workstream packaging | **4 focused workstreams under this umbrella spec**: **Stream A** (Hygiene & Dead-Code Cut), **Stream B** (Modularity & Typed IPC), **Stream C** (Boot & Runtime Performance), **Stream D** (Accessibility & Test Harness). Each runs on its own short-lived integration branch with explicit cross-stream dependencies (`A → B`, `A/B → C`, `WS45 → settingModel & settings a11y`, `WS43 → SquadHost & Wiki/Kanban async I/O`). |
| **D2** | Familiar v1 (WS31) & Telegram stubs | **Delete all retired WS31 code in Wave 1** (`RunEngine.ts`, `FamiliarHost.ts`, `store.ts`, `prompt.ts`, `familiarHostMain.ts`, `familiarHandlers.ts`, `kleron-tools/familiar.ts`, `toolBridge.ts`, `upkeep/`, 68 `familiar*` preload keys, WS31-only shared types & tests) after moving `DirtyWorktreeError` + `FamiliarGit`/`WorktreeState` into `familiar/worktree.ts`. Keep `dropRetiredFamiliarData()` in `src/main/index.ts` for one release window. **Drop unused `familiar.connector.telegram.*` settings keys** until `WS32-9`, while **keeping the `ChatConnector` interface** intact. |
| **D3** | Typed IPC contract | **Keep the flat `window.api.*` surface** (zero churn across 143 renderer callers) backed by a single typed `IpcContract` (`IpcInvokeMap`, `IpcSendMap`, `IpcEventMap`) in `src/shared/ipc/contract.ts`. Split preload into domain modules under `src/preload/domains/*` spread into `api`, and derive `Window['api']` from `typeof api` (eliminating manual `src/preload/index.d.ts` mirroring, 379 raw channel strings, and 378 unchecked `as Promise<...>` casts). |
| **D4** | `stores/chat.ts` & store cycles | **Keep `useChatStore` as the public Pinia facade**, extract the 505-LOC bottom parsers (`L4226-4730`) to `src/renderer/src/utils/chatPostProcess.ts`, move internal domains (stream ingestion, permissions, FIFO queue, SQLite hydration/LRU, auto-titling) into `src/renderer/src/stores/chat/*` modules, and encapsulate `isReplayingHistory`/`replayTerminalId`/`persistentStreamConvIds` behind actions. **Break the 13 Pinia store cycles** via a lightweight typed renderer event bus (`src/renderer/src/utils/appEvents.ts`). |
| **D5** | Iconify bundle subsetting | **Build-time subset `simple-icons` (4.6 MB) and `devicon-plain` (2.8 MB) only** (~7.4 MB saved at boot), driven by the static icon scanner already proven in `bundledIcons.test.ts` plus an explicit `EXTRA_BUNDLED_ICONS` allowlist. **Keep full `lucide` (674 KB)** so dynamic template-literal and widget Lucide icons never risk going blank. |
| **D6** | Async panels & warm-space pause | **Keep Chat and Explorer eager** in `PanelHost.vue` for instant first paint; **lazy-load the other 16 panels and shell modals** (`App.vue:245-268`) via `defineAsyncComponent`. **Extend `useSpaceGrid()`** so `TerminalTab.vue` detaches WebGL2 addons when `!grid.shown`, and `ChatUsageHUD.vue` + `useNativeViewOverlay.ts` pause interval heartbeats when hidden/veiled. |
| **D7** | Main-process async I/O & boot deferral | **Convert hot main-process IPC handlers & services to async `fs.promises` / `execFile`** (`filesystemHandlers.ts`, `WikiService.ts`, `KanbanService.ts`, `fileOps.ts`, `SquadMemory.ts`, `gitConfigGuard.ts`). **Defer non-UI startup past `createWindow()`**: move `pruneRouteLog()`, `installSquad()`, and `restoreLiveSpacesInMain()` post-window, and make `initSecretsService()` non-blocking (exposing a `secretsReady` promise awaited only by secret consumers so Linux Keyring IPC never stalls first paint). |
| **D8** | Accessibility bar & lint enforcement | **Target full WCAG 2.2 AA**, merging all 15 findings from [[accessibility-audit-2026-11]] with the 2026-11-30 audit. Ship a shared `IconButton` wrapper (`label` required → renders both `UTooltip` and `aria-label`). **Raise `--ui-text-dimmed` to ≥ 4.5:1** across dark, light, and Noctalia themes and add automated token-contrast checks to `scripts/audit-colours.mjs`. **Install `eslint-plugin-vuejs-accessibility`** (clean rules as `error`, remaining as `warn` until D3 finishes, then `error`) and promote the Playwright `_electron` + axe runner into `scripts/audit-a11y.mjs` (`npm run audit:a11y`). |
| **D9** | Typography lint & Settings `settingModel(key)` | **Fix all 29 `audit:typography` findings and wire `npm run audit:typography` into `npm run lint` as a hard error** (also extending it to flag raw `font-size: <12px` in `<style>` blocks). **Sequence `settingModel(key)`** (`useSettingsFields.ts`) rollout **after `WS45` merges** (non-WS45 flat tabs such as `SettingsEditor`, `SettingsChat`, `SettingsTerminal`, `SettingsKanban` may adopt it first without colliding with WS45). |
| **D10** | Preload & mounted `.vue` test harness | **Add Vitest preload contract tests** verifying main ↔ preload ↔ renderer channel alignment and argument forwarding. **Add `@vue/test-utils` + `happy-dom`** to Vitest so core UI orchestrators (`Chat.vue`, `CommandPalette.vue`, `KanbanBoard.vue`, `BrutalOverlay.vue`) and keyboard/a11y interactions get fast unit coverage alongside Playwright `_electron`. |

---

## 4. Detailed Workstream Designs

### Stream A — Hygiene & Dead-Code Cut

#### A1. Fix Broken Guardrails, Process Boundaries & Orphaned Code
- **`scripts/audit-colours.mjs`**: Ignore Vue template slot shorthand (`#slot-name` inside `<template ...>` or followed by `-`) so `SettingsOllamaModels.vue:24` (`<template #add-row>`) stops failing `npm run lint`. Extend scan coverage to `src/shared/` (excluding `theme/` and `ansiPalettes.ts`).
- **`tsconfig.web.json:8`**: Remove broad `src/**/*.ts`, `src/**/*.tsx`, `src/**/*.vue` globs that pull `src/main/` into `vue-tsc`; include only `src/renderer/src/**/*`, `src/shared/**/*`, `src/preload/*.d.ts`, `auto-imports.d.ts`, and `components.d.ts`.
- **Process isolation**: Move `ChatMessagePart` and `ChatMessageRole` from `src/renderer/src/types/chat.ts` to `src/shared/chat.ts` and update `src/main/services/ChatDatabase.ts:29` and `src/main/kleron-tools/hub.ts:31`. Fix `src/renderer/src/stores/__tests__/projectGit.test.ts:5` importing from `src/main/store/schema`.
- **Orphaned & dead code**: Delete `src/main/spike/` (656 LOC), remove dead `src/renderer/src/composables/useFileSystem.ts` (0 importers), delete leftover `ipcMain.on('ping', () => console.log('pong'))` in `src/main/ipc/windowHandlers.ts:20`, prefix `src/preload/index.ts:2113` `console.error`, and clean up unreferenced `scripts/spike-*` probes.

#### A2. Retire Familiar v1 (WS31) Codebase (`D2`)
- Move `DirtyWorktreeError` (`RunEngine.ts:281-285`) and `FamiliarGit`/`WorktreeState` into `src/main/familiar/worktree.ts`.
- Delete retired WS31 files: `src/main/familiar/RunEngine.ts` (7,745 LOC), `store.ts` (2,004 LOC), `FamiliarHost.ts` (1,083 LOC), `prompt.ts` (1,046 LOC), `familiarHostMain.ts`, `toolBridge.ts`, `upkeep/`, `src/main/ipc/familiarHandlers.ts` (310 LOC), `src/main/kleron-tools/familiar.ts` (900 LOC), the 68 `familiar*`/`onFamiliar*` preload entries, and WS31-only tests.
- Clean `src/main/ipc/secretsHandlers.ts:7,21`: remove `familiarSecretChanged` and replace hardcoded `squadChatTokenChanged` with a generic secret-change listener registry.
- Remove unused `familiar.connector.telegram.*` settings keys from `src/shared/settings/{types,defaults,metadata}.ts` while preserving `ChatConnector` (`src/main/familiar/connectors/types.ts:147`) for `WS32-9`.
- Split remaining active types/helpers out of `src/shared/familiar/types.ts` (2,379 LOC) into focused files (`shared/familiar/squad.ts`, `connectors.ts`, `helpers.ts`). Keep `dropRetiredFamiliarData()` in `src/main/index.ts` for one release window.

#### A3. Error-Handling, CSS, Raw-HTML & Typography Sweep (`D9`)
- Resolve all **18 uncommented `.catch(() => {})`** calls across 12 files (add explicit reason comment per `AGENTS.md` or log/report) and guard all **8 unguarded `void window.api.*`** calls (`stores/chat.ts:1473,2969,3612`, `useProseAi.ts:202`, `useThemeSync.ts:280`, `useArtifactView.ts:128,188`, `codemirror/lsp/bridge.ts:288,294`). Log failures in empty-state loaders rather than silently clearing to `[]`.
- Consolidate duplicated `.tool-card-*` `<style>` blocks (`ChatToolCard.vue`, `ChatSubagentCard.vue`, `SubagentDetail.vue`, `ChatDiffCard.vue`) onto `.chat-card*` in `src/renderer/src/assets/main.css`; delete duplicate `.scrollbar-thin` in `ContextCardStrip.vue:180-199` and dead `.pixelated` in `PokemonFlyout.vue:131-135`; migrate `MediaPanel.vue:661-773` and `ChatFileReference.vue:197-282` to Tailwind/Nuxt UI tokens.
- Replace clear raw HTML violations: `KeyboardShortcutsSettings.vue:13,117` (`<table>` → `<UTable>`), `ChatPermissionPrompt.vue:108` (`<textarea>` → `<UTextarea>`), `PokemonFlyout.vue:6,57` & `TodoFlyout.vue:9,62,79` (raw `<button>` → `<UButton>`).
- Fix all **29 `audit:typography` findings** across 19 files, extend `scripts/audit-typography.mjs` to catch raw `font-size: <12px` in `<style>` blocks, and wire `npm run audit:typography` into `npm run lint` (`package.json:18`).

---

### Stream B — Modularity & Typed IPC

#### B1. Typed IPC Contract, Domain-Split Preload & Contract Tests (`D3`, `D10`)
- Create `src/shared/ipc/contract.ts` defining typed `IpcInvokeMap`, `IpcSendMap`, and `IpcEventMap`, plus thin typed wrappers (`handleIpc`, `invokeIpc`, `onIpc`).
- Split `src/preload/index.ts` (2,122 LOC) into domain modules under `src/preload/domains/` spread onto the flat `api` object, and derive `src/preload/index.d.ts` from `typeof api` (eliminating 1,257 LOC of hand-mirrored declarations, 379 raw channel strings, 378 `as Promise<...>` casts, and 263 inline `import()` types).
- Standardize or relocate the 43 `ipcMain.handle` calls currently scattered outside `src/main/ipc/` (`squadMain.ts`, `squadThreadsMain.ts`, `PopoutWindowManager.ts`, `formatterHandlers.ts`, `noctalia.ts`).
- Add Vitest preload contract tests under `src/preload/__tests__/` validating channel coverage, argument forwarding, and return-type alignment.

#### B2. Break the 36-File Main-Process Runtime Circular Dependency SCC
- **Decouple `windowBroadcast.ts`**: replace direct `WindowManager` / `PopoutWindowManager` imports with `registerBroadcastTarget(fn)` wired in `src/main/index.ts`.
- **Fix Preview's inverted dependency**: move `revokeAgentPreviewControl` and grant state out of `src/main/kleron-tools/preview.ts:86-97` into `src/main/preview/`.
- **Break `AgentSessionService` ↔ `delegate/index.ts`**: inject session lookup/cancellation callback into `DelegateJobService` at wiring time.
- Add a lightweight Vitest/script cycle guard over `src/main/` and `src/renderer/src/stores/` so new value cycles fail CI.

#### B3. Main-Process Parser, Delegate & Session Decomposition
- **`StreamParserService.ts` (2,291 LOC)**: split Claude Code vs Cursor CLI parsers (`ClaudeStreamParser.ts`, `CursorStreamParser.ts`), decompose the 825-LOC `processStreamObject` into table-dispatched per-event handlers, and make `formatKleronTool` (29 cases) table-driven.
- **`delegate/runners.ts` (2,218 LOC)**: split into `promptBuilder.ts`, `kraRunner.ts`, `cliRunner.ts`, `claudeRunner.ts`, `codexRunner.ts`, `cursorRunner.ts`, and `agyRunner.ts`; extract shared NDJSON extraction primitives shared with chat parsers.
- **Shared session lifecycle & adapter cleanup**: extract shared `IdleTimer`, `SessionRegistry<T>`, and MCP bind/release helper across `ClaudeStreamSession`, `PerTurnCliSession`, `AcpChatSession`, and `HttpAgenticSession`. Decompose `ClaudeStreamSessionService.start` (302 LOC) and `AcpChatSession.connect` (206 LOC). Remove legacy alias shims in `src/main/adapters/kiro/` (`kiroProcess.ts`, `events.ts`, `permissions.ts`, `executionPolicy.ts`); deduplicate `ClaudeCloudExecutor.ts` & `CodexCloudExecutor.ts` and remove the 4 trivial `create*Executor` wrappers; refactor `LocalAgentExecutor.dispatch` (282 LOC, nesting depth 10).

#### B4. Main-Process Service & Handler Decomposition
- **`PreviewSessionManager.ts` (2,058 LOC)**: split `PreviewServerLifecycle.ts`, `PreviewViewHost.ts` (breaking up 255-LOC `wireSessionView`), and CDP/screenshot retention.
- **`LanguageServerService.ts` (1,680 LOC)**: split `LanguageServerSession.ts`, `LanguageServerManager.ts`, and `lspNormalizers.ts`.
- **Fat IPC handlers**: move git business logic out of `src/main/ipc/gitHandlers.ts` (385-LOC `registerGitHandlers`) into `src/main/git/gitService.ts`, and workspace-restoration logic out of `src/main/ipc/projectHandlers.ts` into a dedicated service. Move Kanban `in-review` checkout release into `KanbanService` (eliminating duplication between `kleron-tools/kanban.ts:105-109` and `ipc/kanbanHandlers.ts:13-19`).
- **`SquadHost.ts` (1,628 LOC) + `squadMain.ts` (1,046 LOC)** *(gated on WS43 v1)*: split scheduling/pumping, ask/hand-back flow, PR/review polling, and allowance accounting before it grows into the next `RunEngine`.

#### B5. Renderer Store/Component Decomposition & Cycle Breaking (`D4`)
- **`stores/chat.ts` (4,730 LOC)**: extract L4226–4730 MCQ/plan/diff parsers to `src/renderer/src/utils/chatPostProcess.ts`; extract internal domains to `src/renderer/src/stores/chat/` (stream ingestion, permissions, message queue, SQLite hydration/LRU, auto-titling) behind the `useChatStore` facade; encapsulate `isReplayingHistory`, `replayTerminalId`, and `persistentStreamConvIds` behind store actions.
- **Break the 13 Pinia store cycles**: introduce `src/renderer/src/utils/appEvents.ts` for cross-store notifications (`chat ↔ layout`, `chat ↔ contextCards`, `chat ↔ backgroundTasks`, `worktrees → chat`, `git ↔ layout`); move module-level mutable refs (`isPanelDragging`, etc.) in `stores/layout.ts` behind store actions.
- **Orchestrator `.vue` splits**: extract `retryStreamSession` (`Chat.vue:1468-1610`) into `useChatSend.ts`/`useChatRetry.ts` and scroll physics (`L1005-1295`) into `useChatScroll.ts`; split `CommandPalette.vue` (1,610 LOC) into typed per-mode provider modules (eliminating 3 of the repo's 7 `any`s); extract `App.vue` boot wiring into `useAppBootstrap.ts` and consolidate the 14 tiny `use*Commands.ts` + 3 `use*OpenHandler.ts` files.

#### B6. Renderer DRY Patterns (`D9`)
- Add `useIpcListener(subscribe, handler)` to replace the 86 repeated `onMounted`/`onUnmounted` IPC subscription blocks.
- Unify `EditorEmptyState.vue`, `MediaEmptyState.vue`, `ArtifactEmptyState.vue`, and `WikiEmptyState.vue` around a shared `useRecentDiskFiles` composable + `<RecentFilesEmptyState>`.
- Fold `wikiMd` (`utils/markdownWikilink.ts`) into `utils/markdown.ts` (one theme-sync path).
- Unify the 4 model-catalog singletons (`useAntigravityModels`, `useOllamaModels`, `useKiroModels`, `useCatalogModels`) on a shared `createModelCatalogStore` factory with consistent error handling.
- Convert `KleronToolWidget.vue:2-65` (15-branch `v-if`) to a `Record<Kind, Component>` map; remove the 3 15-line `<DockviewProviders>` wrapper SFCs (`AgentsPanelWrapper`, `FileExplorerPanel`, `GitPanel`) by wrapping once inside `PanelHost.vue`.
- Add `settingModel(key)` to `src/renderer/src/composables/useSettingsFields.ts` and replace the ~206 hand-written computeds across settings tabs *(sequenced after `WS45` merges; non-WS45 flat tabs may land first)*.

---

### Stream C — Boot & Runtime Performance

#### C1. Startup Bundle & Main Boot Deferral (`D5`, `D6`, `D7`)
- **Iconify build-time subsetting (`D5`)**: generate subsets of `simple-icons` (4.6 MB) and `devicon-plain` (2.8 MB) at build time using the `bundledIcons.test.ts` scanner + `EXTRA_BUNDLED_ICONS` allowlist; keep full `lucide` (674 KB).
- **Async panels & modals (`D6`)**: keep Chat and Explorer eager in `PanelHost.vue`; wrap the remaining 16 panels and `App.vue` shell modals in `defineAsyncComponent` so `@xterm/*`, `@codemirror/*`, and `katex` stay off the initial Hub chunk.
- **Lazy Shiki grammars**: switch `src/renderer/src/utils/shiki.ts:8-42,113-121` from 33 eager grammars to cached on-demand `highlighter.loadLanguage(lang)`.
- **Main-process boot deferral (`D7`)**: move `pruneRouteLog()`, `installSquad()`, and `restoreLiveSpacesInMain()` past `createWindow()` in `src/main/index.ts`; make `initSecretsService()` non-blocking with a `secretsReady` promise awaited only by secret consumers.
- *(Coordinate with `WS25-22` to verify packaged boot trace has no long tasks >200 ms.)*

#### C2. Main-Process Async I/O, IPC Batching & SQLite (`D7`)
- **Async I/O**: convert hot sync calls in `src/main/ipc/filesystemHandlers.ts` (`readDirectory`, `readFile`, `readFileBytes`, `writeFile`, `rename`, `duplicate`, screenshot/attachment writes), `fileOps.ts`, `SquadMemory.ts`, and `gitConfigGuard.ts` (`execFileSync` → `execFile`) to async APIs. Convert `WikiService.ts` and `KanbanService.ts` *(gated on WS43 v1)*.
- **IPC batching**: unify the duplicated `setImmediate` batchers (`StreamParserService`, `TerminalManager`, `ClaudeStreamSession`) into a shared 16ms/turn IPC batcher and route `http-agentic/session.ts:500-505,964`, `kiro/session.ts:45`, `antigravity/agySession.ts:27`, and `perTurnCliSession.ts:259,268` through it. Batch `FileWatcherService.ts:226-228` `fs:changed` per debounce window; gate the 30s git poll (`L263-267`) on window focus/active space; throttle `previewInspectorIpc.ts:154` `PICKER_HOVER`.
- **SQLite**: batch `ChatDatabase.ts:730-749` (`compactConversationMessages`) into one transaction; add index `conversations(pinned DESC, updatedAt DESC)`; promote `subagent_runs` status to an indexed column so `countSubagentRuns` drops full-table `json_extract` scans; cache hot prepared statements and audit `SquadStore.ts` for N+1s/unbounded tables.

#### C3. Renderer Streaming, Warm-Space Pause & Large Lists (`D6`)
- **Incremental streaming markdown**: in `src/renderer/src/composables/useMessageSegments.ts:442-460`, split streaming `TextPart` into settled leading blocks (cached in `htmlCache`) + active trailing block so Shiki doesn't re-highlight closed code fences at 60 fps.
- **Warm-space pause**: wire `TerminalTab.vue` to `useSpaceGrid()` so WebGL2 addons detach when `!grid.shown`; pause `ChatUsageHUD.vue:263` 1s `setInterval` and `useNativeViewOverlay.ts:259-263` heartbeat when hidden/veiled.
- **DOM & reactivity hotspots**: virtualize `HistoryPanel.vue:71-86` with `@tanstack/vue-virtual`; replace `FileNavTree.vue:230-240` `original()` O(N) recursive lookup with an ID `Map`; defer `<UContextMenu>`/`<UTooltip>` on `AgentMessage.vue:13,85-119` (and clear `msgCopyTimeout` on unmount); eliminate ~25 `will-change: transform, filter, opacity` layers in `GeneratingIndicator.vue:126-130`; replace `watch(runs, ..., { deep: true })` in `stores/agentRuns.ts:819` with explicit `schedulePersist()` calls.

---

### Stream D — Accessibility (WCAG 2.2 AA) & Component Test Harness (`D8`, `D10`)

Unifies all 15 findings from [[accessibility-audit-2026-11]] with the 2026-11-30 audit:

#### D1. Quick Wins, Dialog Semantics & Naming
- `<html lang="en">` on `src/renderer/index.html:2` plus popout and widget HTML shells *(Audit #6)*.
- Accessible dialog names (`title` / `aria-label`) on `CommandPalette.vue:2`, `SubagentModal.vue:4`, and the palette listbox *(Audit #7)*.
- `title` or `aria-hidden="true" tabindex="-1"` on hidden widget iframes (`stores/widgets.ts:321`) *(Audit #14)*.
- Real `<button type="button">` trigger for `KanbanTriageSection.vue:8` *(Audit #3)*.
- Fix the 5 `label-content-name-mismatch` triggers (workspace-mode toggle, project picker, 3 status-bar usage meters) so `aria-label` starts with visible text *(Audit #8)*.
- Convert `BrutalOverlay.vue:11-39` to `<UModal :dismissible="false">` (or `role="alertdialog" aria-modal="true"` with focus trap, focus restoration, and `motion-reduce:`).

#### D2. `IconButton`, Form Labelling, Contrast Floor & Target Sizes
- Build shared `IconButton.vue` (`label: string` required → sets both `aria-label` and `<UTooltip :text="label">`) and migrate all **57–63 unnamed icon-only buttons** (`TopMenu.vue:183`, `DiffTab.vue`, `PreviewPanel.vue`, `GitBranchBar.vue`, `TerminalPanel.vue`, `MediaPanel.vue`, `AgentMessage.vue`, `KanbanToolbar.vue`, `FileExplorer.vue`, `PanelTab.vue`, `PanelActions.vue`, etc.) *(Audit #2)*.
- Label the **~63 placeholder-only form controls** (`FileExplorer`, `FindInFilesPane`, `KanbanToolbar`, `EditorFindWidget`, `EditorGotoLineWidget`, `GitCommitBox`, `KanbanCardView`, inline rename inputs, unlabelled settings switches *(settings switches post-WS45)*) *(Audit #4)*; add `aria-pressed` / radio semantics to `ChatPermissionPrompt.vue:80-99`.
- Raise `--ui-text-dimmed` in `src/shared/theme/` to **≥ 4.5:1** against `bg-default` and `bg-elevated` across dark, light, and Noctalia palettes, and add automated token-contrast verification + `text-*/NN` opacity checks to `scripts/audit-colours.mjs` *(Audit #5)*.
- Ensure compact interactive chips/triggers (`KanbanCardView.vue`, `size-5` icon buttons) meet the **24×24px** minimum hit area *(Audit #12)*.

#### D3. Keyboard Operation, Focus Visibility, Landmarks, Live Regions & Motion
- **Keyboard-operable Kanban (`KanbanCard.vue`, `KanbanBoard.vue`, `KanbanColumn.vue`)**: focusable cards, Enter to open, Space to select, Alt+Arrow to reorder/move across columns, "Move to…" context menu, and polite live-region move announcements *(Audit #1)*.
- **Keyboard-operable expanders, chips & resizers**: fix clickable `div`/`span` controls (`KanbanColumn.vue:19-23`, `ChatPlanCard.vue:35`, `ChatToolCard.vue:30`, `TerminalPaneGroup.vue:38`, `ContextCardChip.vue:25` `@keydown.enter`/`.space`); give resize handles (`ChatSidebar.vue:227`, `TerminalPaneGroup.vue:32`) `role="separator"`, `aria-orientation`, `aria-valuenow`, `tabindex="0"`, and arrow-key resizing; add F2 / context-menu rename *(Audit #9)*.
- **Focus visibility**: remove `tabindex="-1"` from `.code-copy-btn` (`utils/markdown.ts:80`); add `focus-within:opacity-100 focus-within:pointer-events-auto` to `AgentMessage.vue:83` and the ~12 hover-only reveal sites (`HubSpacesColumn.vue:172`, `insights/*`); add `.panel-host [role=treeitem]:focus-visible` ring; replace all 6 bare `outline-none` sites (`KanbanBoard.vue:5`, `ArtifactSvgView.vue:23`, `ChatPermissionPrompt.vue:112`, `TerminalPanel.vue:42`, `ChatSidebar.vue:98`, `ContextCardChip.vue:74`) with `focus-visible:` rings *(Audit #10)*.
- **Landmarks, headings, status & live regions**: add `<main>` + active-space `<h1>` when inside a Space (`App.vue`), `<footer>`/`role="contentinfo"` on `BottomBar.vue`, named `role="region"` per dock group, fix heading jumps (`WellbeingPanel`, `AgentsPanel`) *(Audit #13)*; add turn-boundary polite live region to `Chat.vue`, `role="alert"` on `ChatPermissionPrompt.vue` and `VersionControlView.vue` errors, and single `.sr-only` live text in `GeneratingIndicator.vue` *(Audit #11)*; add `.sr-only`/`aria-label` to color-only status dots (`WidgetSlot`, `SpaceTile`, `FamiliarTile`).
- **Reduced motion & forced colors**: add global `@media (prefers-reduced-motion: reduce)` and `@media (forced-colors: active)` blocks in `src/renderer/src/assets/main.css`, and guard remaining `animate-ping`/`animate-pulse`/`animate-spin` and `chat-markdown.css` keyframes *(Audit #15)*.

#### D4. Automated A11y Guards & Mounted `.vue` Test Harness (`D8`, `D10`)
- Install `eslint-plugin-vuejs-accessibility` in `eslint.config.mjs` (clean rules as `error`, flip remaining to `error` once D1–D3 land) and add a lint/audit check rejecting icon-only `UButton`s without an accessible name.
- Promote the Playwright `_electron` + axe-core runner from `/tmp/a11y-audit/` to `scripts/audit-a11y.mjs` (`npm run audit:a11y`).
- Install `@vue/test-utils` + `happy-dom` in Vitest and add initial mounted smoke + keyboard/a11y interaction tests for `Chat.vue`, `CommandPalette.vue`, `KanbanBoard.vue`, and `BrutalOverlay.vue`.

---

## 5. Proposed Workstreams, Card Breakdown & Serialization

Cut 2026-12-01: 26 cards across 4 workstreams. The placeholder ids below are kept in the card bodies. Card ids:

| Stream | Workstream | Cards |
|---|---|---|
| 1 Hygiene | WS46 | `HYG-1..5` → `WS46-1..5` |
| 2 Modularity | WS47 | `MOD-1..9` → `WS47-1..9` |
| 3 Performance | WS48 | `PRF-1..6` → `WS48-1..6` |
| 4 Accessibility | WS49 | `A11Y-1..6` → `WS49-1..6` |

Card-level `dependsOn` edges encode the serialization below. `WS47-5` and `WS48-4` carry a WS43 workstream dependency, and `WS47-9` and `WS49-3` a WS45 one. While cutting, the Kiro shims and cloud executors moved from `MOD-4` into `MOD-3`, which owns the adapters.

### Workstream 1 — Hygiene & Dead-Code Cut (Wave 1, no upstream deps)
| Placeholder | Card Title | Spec Refs | Contention / Notes |
|---|---|---|---|
| `HYG-1` | Fix `audit-colours` `#add-row`, `tsconfig.web` scope, `shared/chat.ts` boundary & dead files | `D9` | Unblocks WS45 lint immediately; touches `eslint`/`tsconfig`/`scripts` |
| `HYG-2` | Decouple `DirtyWorktreeError` & delete retired Familiar v1 (WS31) + Telegram settings keys | `D2` | **Must land before `MOD-1`** (removes 68 dead preload methods) |
| `HYG-3` | Error-handling sweep: uncommented `.catch()`, unguarded `void window.api.*`, bare `console.*` | — | Independent of WS45 / WS43 |
| `HYG-4` | CSS & raw-HTML cleanup: `.chat-card*` consolidation, `MediaPanel`/`ChatFileReference`, raw controls | `D9` | Disjoint from WS45 |
| `HYG-5` | Fix 29 `audit:typography` findings and wire `audit:typography` into `npm run lint` | `D9` | Runs after `HYG-4`; edits `package.json` |

### Workstream 2 — Modularity & Typed IPC (Wave 2, depends on Stream 1)
| Placeholder | Card Title | Spec Refs | Contention / Notes |
|---|---|---|---|
| `MOD-1` | Typed `IpcContract`, domain-split `src/preload/domains/*`, derived `index.d.ts` & preload tests | `D3`, `D10` | **Serialized sole owner of `src/preload/`**; runs after `HYG-2` |
| `MOD-2` | Break 36-file main runtime circular SCC + CI cycle guard | — | Touches `windowBroadcast`, `preview`, `AgentSessionService`/`delegate` |
| `MOD-3` | Split `StreamParserService` (Claude/Cursor) & `delegate/runners` + shared NDJSON/session lifecycle | — | Disjoint from `MOD-1`/`MOD-4` |
| `MOD-4` | Decompose `PreviewSessionManager`, `LanguageServerService`, fat `gitHandlers`/`projectHandlers`, Kiro shims & cloud executors | — | Runs after `MOD-2` (preview grant move) |
| `MOD-5` | Decompose `SquadHost.ts` + `squadMain.ts` (scheduling, asks, polling, allowance) | — | **Gated on `WS43` v1** |
| `MOD-6` | Decompose `stores/chat.ts` facade + `stores/chat/*` + `utils/chatPostProcess.ts` & break 13 store cycles (`appEvents`) | `D4` | Avoid running concurrently with `WS10-17`/`WS10-18` |
| `MOD-7` | Decompose `Chat.vue`, `CommandPalette.vue` (typed mode providers) & `App.vue` boot/commands | `D4` | Runs after `MOD-6` |
| `MOD-8` | Renderer DRY: `useIpcListener`, unified `EmptyState`, unified `markdown.ts`, model-catalog factory, `KleronToolWidget` map, `<DockviewProviders>` cleanup | `D4` | `PanelHost.vue` change serialized before `PRF-1` |
| `MOD-9` | Add `settingModel(key)` in `useSettingsFields.ts` & eliminate ~206 settings computed wrappers | `D9` | **Gated on `WS45` merge** |

### Workstream 3 — Boot & Runtime Performance (Wave 3, depends on Stream 1 & `MOD-8`)
| Placeholder | Card Title | Spec Refs | Contention / Notes |
|---|---|---|---|
| `PRF-1` | Build-time Iconify subset (`simple-icons` + `devicon-plain`, keep full `lucide`), `PanelHost` `defineAsyncComponent` & lazy Shiki | `D5`, `D6` | Paired with `WS25-22`; runs after `MOD-8` (`PanelHost.vue`) |
| `PRF-2` | Main-process boot deferral (`pruneRouteLog`, `installSquad`, `restoreLiveSpacesInMain`, non-blocking `secretsReady`) | `D7` | Touches `src/main/index.ts`; paired with `WS25-22` boot trace |
| `PRF-3` | Hot main-process async I/O (`filesystemHandlers`, `fileOps`, `SquadMemory`, `gitConfigGuard`) | `D7` | Independent of `WS43` |
| `PRF-4` | Async `WikiService` & `KanbanService` I/O | `D7` | **Gated on `WS43` v1** |
| `PRF-5` | Unified 16ms IPC batcher (HTTP/ACP/CLI streams), batched `fs:changed`, idle-gated git poll, hover throttle & `ChatDatabase` batch/indexes | `D7` | Runs after `MOD-3` |
| `PRF-6` | Incremental streaming markdown block cache, warm-space pause (`TerminalTab` WebGL, `ChatUsageHUD`, `useNativeViewOverlay`), `HistoryPanel` virtualization & `FileNavTree` map | `D6` | Independent once `MOD-6` lands |

### Workstream 4 — Accessibility & Component Test Harness (Wave 4, depends on Stream 1)
| Placeholder | Card Title | Spec Refs | Contention / Notes |
|---|---|---|---|
| `A11Y-1` | Quick wins: `<html lang>`, dialog names, `BrutalOverlay` modal/trap, Triage `<button>`, iframe titles, 5 label-content-name fixes | `D8` | Fast zero-conflict win |
| `A11Y-2` | Shared `IconButton` wrapper + migrate 57–63 unnamed icon buttons + 24px compact hit targets | `D8` | Touches many `.vue` headers/toolbars |
| `A11Y-3` | Label ~63 placeholder-only controls, `ChatPermissionPrompt` `aria-pressed`, raise `--ui-text-dimmed` ≥ 4.5:1 + contrast check in `audit-colours.mjs` | `D8` | Settings switch labels **gated on `WS45` merge** |
| `A11Y-4` | Keyboard Kanban (focus, Enter/Space, Alt+Arrow, live announcements) + keyboard resizers, expanders & `ContextCardChip` keys | `D8` | Runs cleanly in parallel with `A11Y-2`/`A11Y-3` |
| `A11Y-5` | Focus visibility (`.code-copy-btn`, `AgentMessage` `focus-within`, treeitem ring, 6 `outline-none`), Space landmarks (`<main>`/`<h1>`/`<footer>`), chat/permission live regions, global `prefers-reduced-motion` + `forced-colors`, status-dot labels | `D8` | Touches `App.vue`, `main.css`, `Chat.vue` |
| `A11Y-6` | Install `eslint-plugin-vuejs-accessibility`, promote `scripts/audit-a11y.mjs` (`npm run audit:a11y`), add `@vue/test-utils` + `happy-dom` smoke/a11y suite | `D8`, `D10` | Final wave — flips a11y lint rules to `error` after `A11Y-1..5` |

---

## 6. Verification & Exit Criteria

- **Stream 1 (Hygiene)**: `npm run lint` (including `audit:colours` and `audit:typography`), `npm run typecheck`, and `npm run test:run` pass; `RunEngine.ts` and retired WS31 files gone; 0 `main → renderer` imports; 0 uncommented `.catch(() => {})` or unguarded `void window.api.*`.
- **Stream 2 (Modularity & Typed IPC)**: 0 value circular dependencies in `src/main/` and `src/renderer/src/stores/` (verified by CI guard); `src/preload/index.d.ts` derived from `typeof api` with 0 `as Promise<...>` casts and passing preload contract tests; no active non-schema file >1,500 LOC.
- **Stream 3 (Performance)**: Renderer initial icon payload drops by ≥7 MB; Hub initial chunk excludes `@xterm/*`, `@codemirror/*`, and `katex`; packaged boot trace (with `WS25-22`) shows 0 long tasks >200 ms; 0 `fs.*Sync` calls left in `filesystemHandlers.ts`, `WikiService.ts`, `KanbanService.ts`, or `fileOps.ts`; switching to Hub / hidden space releases terminal WebGL2 contexts and stops `ChatUsageHUD` 1s ticks.
- **Stream 4 (Accessibility & Tests)**: `npm run audit:a11y` (Playwright `_electron` + axe-core WCAG 2.2 AA) reports **0 critical/serious violations** across Hub, Space, Explorer, Chat, Kanban, Wiki, Command Palette, and Settings; `eslint-plugin-vuejs-accessibility` passes with 0 errors; `@vue/test-utils` + `happy-dom` tests pass for `Chat.vue`, `CommandPalette.vue`, `KanbanBoard.vue`, and `BrutalOverlay.vue`.
