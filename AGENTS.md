# AGENTS.md — Kleron Agent Instructions

This is the single source of truth for every AI agent working in this repo (Claude Code, Gemini CLI, Antigravity, Codex, Cursor). `CLAUDE.md` and `GEMINI.md` import this file and add only tool-specific notes. Do not duplicate content from here into those files — edit it here.

## Project Overview

Kleron is an Electron desktop **agentic command center** — a panel-based workspace where chat drives agent orchestration, terminals show execution, and a built-in wiki/kanban powers spec-driven workflows. It coordinates multiple LLM CLI agents (Claude Code, Antigravity/Gemini, Codex, Cursor Composer) via WebSocket messaging and IPC, surfacing their activity in a unified UI.

## Stack

- **App shell**: Electron 39 via `electron-vite` (v5)
- **UI framework**: Vue 3 (standard SPA in renderer — not the Nuxt meta-framework)
- **Component library**: `@nuxt/ui` v4.10 (used standalone in Vue 3)
- **Styling**: Tailwind CSS v4.2
- **Panel system**: Dockview v6 (`dockview-core` + `dockview-vue`)
- **Code editor**: CodeMirror 6 (in EditorPanel — tabbed, with diff mode and LSP-backed IntelliSense)
- **Syntax highlighting**: Shiki v4 (inline previews in chat/explorer)
- **Terminal**: xterm.js 5 + node-pty
- **State management**: Pinia stores (`src/renderer/src/stores/`)
- **Language**: TypeScript throughout (main, preload, renderer, shared)
- **Linting/formatting**: ESLint + Prettier

## Project Structure

```
src/
  main/       # Electron main process (Node/Electron APIs)
  preload/    # Preload scripts (contextBridge)
  renderer/   # Vue 3 app (everything UI-related lives here)
  shared/     # Types and settings schema shared across processes
```

## Golden Rules (from the project creator)

### 1. Lean on existing patterns — DRY, no codebase bloat

- Before introducing a new class, service, store, adapter, or state cache, audit the code already doing similar work (e.g. `AgentSessionService`, `chatStore`, existing Pinia stores, existing stream events/adapters).
- Do not stand up parallel abstractions, duplicate state machines, or redundant helpers. Every new structure is maintenance overhead on top of what is already there.
- Review your own diff before finishing: if something new could have reused an existing pattern, rework it.

### 2. Nuxt UI first — never roll custom CSS when a primitive exists

- `@nuxt/ui` v4 is the component library. In 90%+ of cases custom CSS is unnecessary. Do NOT hand-roll CSS or build HTML controls from scratch when a Nuxt UI component exists (`UButton`, `UInput`, `UCard`, `UDropdownMenu`, `UContextMenu`, `UTabs`, `UTable`, `UCommandPalette`, `UModal`, `UPopover`, etc.).
- Extend through Nuxt UI's own surfaces, in this order of preference:
  - Component props and variants (`color`, `variant`, `size`, `leading-icon`, ...)
  - The `ui` prop for targeted class overrides on internal elements
  - Default and named slots (`#leading`, `#trailing`, `#header`, `#footer`, ...) for layout and content injection
  - Theme tokens in `app.config.ts` and Tailwind utilities
- Before writing UI, look up the component in the Nuxt UI MCP (see below) or the docs. If neither is reachable, read `https://ui.nuxt.com/llms.txt` (full version: `https://ui.nuxt.com/llms-full.txt`). Existing usages in `src/renderer/src/components/` are the reference for house style.

### 3. Solo-developer philosophy — collaboration stays at the edges

- Kleron is built for **solo developers**. Do not bake team/multiplayer infrastructure or cloud services into the core shell.
- Collaboration experiments (e.g. a locally hosted middleman server syncing `.kleron/` project and knowledge files by UUID over Tailscale, `created_by` attribution, keeping those files out of git) must be local-first, lightweight, optional, and isolated — a custom panel widget or a separate process, never a dependency of core workflows.

## MCP Servers

- **`nuxt-ui-remote`** — the official Nuxt UI MCP (`https://ui.nuxt.com/mcp`, HTTP transport). Use it to look up components, props, examples, and composables before building or modifying UI. Tools: `list-components`, `get-component`, `get-component-metadata`, `get-example`, `search-components-by-category`, `get-documentation-page`. Registered for Claude Code in `.mcp.json` and for Gemini CLI in `.gemini/settings.json`; Antigravity users add it in the Antigravity MCP store or `mcp_config.json`.

## Architecture Conventions

- **No Nuxt meta-framework runtime** — no Nuxt-specific APIs, SSR, or auto-imports that depend on the Nuxt server engine. `@nuxt/ui` is used purely as a Vue 3 component library.
- **Renderer is a standard Vue 3 SPA** — all features are panels. The Hub (WS35, `views/Hub.vue`) is the home surface and replaced the Welcome page. `App.vue` renders it directly, and there is no router (Nuxt UI runs with `router: false`).
- **Strict process isolation** — main (`src/main/`) and renderer (`src/renderer/`) communicate only via contextBridge/preload (`src/preload/`). Never import main modules in renderer or vice versa. Shared types live in `src/shared/`.
- **Programmatic panel opens stay off the rails** — every programmatic open (file click, a Settings button, a palette command, an agent opening a doc) goes through the layout store's `resolvePosition` ladder, which only ever targets main-grid groups. Edge rails hold what the active preset seeds there (Agentic and Designer seed Explorer, Agents and Git; Minimal and Writing seed Explorer alone) plus whatever the user places there via a rail's `+` or a drag; direct `api.addPanel` outside the store, `PanelHost`, and the picker is lint-banned. Closing a preset-seeded rail panel and reopening it by command returns it to that rail (recreating the rail if it was dropped); every other panel reopens in the main grid.
- Keep components focused and composable. Prefer small, single-responsibility components.
- Do not over-engineer. Only build what the current phase requires.

### Error Handling

- **Never fail silently on user actions** — catch failures and call `notifyError` (`src/renderer/src/utils/notifyError.ts`) with what failed, why, and what to do next. Never `void` a click- or keyboard-handler promise unless the callee reports its own failures (as `useEditorPanel().openFile` does).
- **Classify failures per `src/shared/errorStrategy.ts`** — transient polls stay quiet (`swallowTransient`), while persistent failures report once.
- **Provide actionable remedies** — prefer an action on the toast (Retry, Copy command, Open settings) when one exists.

### Diagnostics

`diagnostics.jsonl` is what testers send back. A signal that doesn't reach it might as well not exist, and a flood of lines buries the one that matters.

**Levels.** The main-process console tee (`src/main/diagnostics/mainDiagnostics.ts`) writes `log`/`info`/`warn`/`error` to the file and drops `debug`. So pick the level by whether the line must reach a tester:

| Level | Meaning | Example |
| --- | --- | --- |
| `debug` | Expected noise only, never a failure. Never reaches the file. | Language-server chatter (`LanguageServerService.ts`, `lsp/transport.ts`) |
| `info` | A state change a tester would want to line up against | `space:open`/`show`/`hide`/`suspend`/`close`, window reload, process spawns |
| `warn` | Degraded but recoverable, or data at risk | A `space:restore` failure, a refused `space:open` |
| `error` | A user action failed | A save, send or checkout the user asked for fails; uncaught exceptions |

Decision (WS26-7): `console.debug` in `src/main` means "fine to lose". Anything that signals a failure or data at risk is `warn` or higher, even when it is noisy. Fix the noise with a budget (below), not by lowering the level.

**Structured record or console line.** Use a structured record when the event needs a tag someone can filter on, or carries data (IDs, counts, reasons):

- main: `getDiagnosticsLog().record({ src: 'main', level, tag, msg, data })` (see `src/main/git/repoHealth.ts`, `recordSpace` in `src/main/ipc/projectHandlers.ts`)
- renderer: `diagEvent(tag, msg, data?, level = 'info')` from `src/renderer/src/diagnostics/install.ts`, which reports over IPC through `src/main/ipc/diagnosticsHandlers.ts` and does nothing when diagnostics is off (see `git:checkout-confirm` in `RepoSwitcher.vue`)

A prefixed `console.*` line is enough for local context that only matters next to other lines, such as `[terminal:spawn]` in `src/main/terminal/TerminalManager.ts`. The tee records it under the `console` tag. Never use a bare unprefixed `console.*`.

**Tag namespace.** Tags are `area:event`, lowercase and hyphenated. Reuse an existing area before adding one, and add new tags to this list in the same PR.

- window: `window:created`, `window:navigation`, `window:did-finish-load`, `window:did-fail-load`, `window:render-process-gone`, `window:unresponsive`, `window:responsive`, `window:preload-error`
- process: `main:stall`, `process:uncaughtException`, `process:unhandledRejection`, `startup`, `console`
- spaces: `space:open`, `space:show`, `space:hide`, `space:suspend`, `space:close`, `space:restore`
- git and permissions: `git:repo-unreadable`, `git:repo-recovered`, `git:checkout-confirm`, `permission:denied`
- ipc: `ipc:handler-failed` (a handler threw or rejected, error), `ipc:handler-error` (a handler resolved `{ ok: false, error }`, warn). Both are recorded centrally by the `ipcMain` wrapper in `mainDiagnostics.ts`, once per channel and message per minute with a `repeats` count, so handlers don't log their own failures.
- renderer page: `page:load`, `page:unload`, `window:error`, `window:unhandledrejection`, `vue:error`, `vue:warn`
- renderer layout and perf: `dock:health`, `chat-zone`, `perf:longtask`, `perf:input`, `perf:frame`, `perf:vue`
- dev only: `hmr:update`, `hmr:full-reload`, `hmr:invalidate`, `hmr:ws`, `vite:error`

**Repeats.** Write one line per distinct cause, with a count, not one per call. B0 QA logged 311 error lines in about a second from one cause (dubious ownership).

- State-shaped failures: log once when the failure starts and once when it clears. `src/main/git/repoHealth.ts` is the model (`git:repo-unreadable`, then `git:repo-recovered`), classified by `src/shared/gitHealth.ts`.
- Bursts: rate-limit with `createReportBudget(limit, windowMs)` from `src/shared/diagnostics.ts`, as the perf observers in `install.ts` do.
- Repeats of one cause: fold them with `createRepeatCollapser(windowMs)` from `src/shared/diagnostics.ts`, which reports the first and then a `repeats` count (see the IPC failure recorder in `mainDiagnostics.ts`).
- Classify per `src/shared/errorStrategy.ts`: transient polls use `swallowTransient`, persistent failures use `reportCritical`.

**Swallowed errors.** A `catch {}` or `.catch(() => {})` needs a comment saying why the failure is expected. Without one, it logs.

```ts
// Good: the reason is stated
await fs.unlink(tmp).catch(() => {
  // already gone: a previous run cleaned it up
})
// Good: unexpected, so it is logged with its context
try {
  restore(saved)
} catch (err) {
  console.warn('[space:restore] could not restore live spaces', err)
}
```

Decision (WS26-7): no new lint rule. `no-empty` (with `allowEmptyCatch: false`) already rejects an uncommented `catch {}`. `.catch(() => {})` passes lint because `@typescript-eslint/no-empty-function` allows arrow functions across the repo, and turning that off would also flag every intentional no-op callback. The WS26-8 and WS26-9 audits check these by hand.

**Context.** Failure lines carry the IDs needed to follow them: conversation ID, space id and root, IPC channel, tab ID. Put them in `data`, not interpolated into `msg`, so they stay filterable. The renderer adds window and document context itself.

### File References in Chat

- **Always use workspace-relative paths**: e.g. `src/main/adapters/antigravity/session.ts` or `[session.ts](src/main/adapters/antigravity/session.ts)`.
- **Never use `file:///` URIs, absolute local filesystem paths, or URL-encoded characters (e.g. `%20`)**.
- Kleron's chat markdown parser natively intercepts workspace-relative file paths and renders them as interactive, clickable `.chat-file-ref` preview/editor pills. `file:///` URIs break or bypass this parser.

### Settings &amp; Theming (established Phase 2.75)

- **Settings consumer**: `useSettingsStore` (Pinia) in renderer — `useSettings` and `useEditorSettings` are deleted.
- **Settings source of truth**: `src/shared/settings/schema.ts` — every new settings key goes here first.
- **Settings UI**: every new setting must also be wired into the matching tab component in `src/renderer/src/components/settings/` (computed getter/setter, template control, description) — the schema alone does not surface in the UI.
- **Theme sync**: the `useThemeSync` composable (initialized once in `App.vue`) is the canonical bridge for Nuxt UI → CodeMirror → xterm theme updates.
- **Theme derivation**: direct Tailwind palette hex lookup, not runtime CSS var / oklch resolution.

## App Layout

- **Top Header**: Logo (toggles the Spaces strip; in the Hub, folds the Spaces column) | Spaces menu, then File/View/Go menus | Layout preset selector | `+`
- **Hub ↔ space**: the Spaces column and strip share one left slot, and the column folds into the strip in place. Everything to its right switches between the Hub and the space's panel grid. The space stays mounted behind the Hub (see `spec-hub`, H1–H19).
- **Panel layout**: dockable panels arranged around an omnipresent **Chat** panel in the center column. Panels dock into left / right / bottom slots with tab stacking and drag-to-move.
- **Panel inventory**: ChatPanel (center, always-visible), FileExplorerPanel (left), TerminalPanel (bottom), AgentsPanel (right), GitPanel (right), ProsePanel (right), EditorPanel (right — tabbed CodeMirror with diff support), PreviewPanel (right), InsightsPanel (right), WellbeingPanel, SettingsPanel, DynamicTimerPanel

## Milestones

- **M1 — The Pivot** *(complete)* — Panel system (Dockview), chat promotion, MarkdownPanel, EditorPanel, external editor integration, view/builder cleanup
- **M2 — Context-Aware** *(complete)* — Context cards, drag-to-chat, preview panel extraction, insights panel, picker → chat
- **M2.5 — QoL Polish** *(complete)* — Command palette expansion, keyboard shortcut audit, settings cleanup aligned with panel flows
- **M3 — Upgraded Chat** *(complete)* — SQLite persistence, multi-chat sidebar, diff cards, plan cards, skill suggestions, permission prompts, context card improvements, usage HUD, AgentsPanel (replacing Timeline)
- **Speech I/O** *(complete)* — Piper TTS (Phase 1, bundled binary) + Whisper STT (Phase 2, GGML model on-demand)
- **MX — CLI Transport** *(complete)* — Persistent `--input-format stream-json` Claude sessions replacing one-shot `-p` invocations
- **0.9 — Project Management Layer** *(active)* — Wiki panel (Obsidian-compat), kanban panel, `/task` commands, git-tracked project management, agent orchestration.
- **1.0 RC — Self-Contained &amp; Shippable** *(planned)* — All core panels stable, PM layer functional, no critical gaps

The milestone names above predate the app's version numbers. For what ships in which release, see **Versioning &amp; Branches** below.

**Standing policy (from M2.5 onward):** every milestone ships its own command palette entries, shortcut bindings, and settings keys alongside each feature — not deferred to a polish pass.

**Experience modes (WS24):** every new feature flag and panel ships its `minTier`. In `src/shared/settings/metadata.ts`, give the key a `tier`: `{ min: 'lite' | 'nimble' | 'advanced' }` for booleans, `{ values: { … } }` for per-mode defaults, or `'ungated'` for a sub-setting of an already-gated feature, with a one-line reason comment (`tier: 'ungated' // sub-setting of x.enabled`). Advanced never gets its own values, because it is the base. Record non-obvious calls in the Tier decisions table of the `spec-experience-modes` wiki doc. `__tests__/modes.test.ts` fails on an undeclared `*.enabled`, `panels.enabled.*`, `chat.allow*` or `chat.show*` key.

## Agent Integrations

- **Claude effort levels**: `low`, `medium`, `high`, `xhigh`, `max`, `ultracode` — `max` and `ultracode` are Claude-only (filtered out for non-Claude brands).
- **CLI flags are brand-specific** — do NOT copy flags from one agent CLI (e.g. Hermes `-q`) to another (e.g. Codex). Verify each agent's actual flags before implementing.
- When adding new agent/model support, enumerate ALL options upfront — don't ship a partial list and wait for the user to notice missing ones.

## Debugging Approach

- **Third-party UI components** (Dockview, CodeMirror, xterm, etc.): FIRST inspect the rendered DOM for injected classes/themes, THEN check the component's props/API for theme overrides, BEFORE theorizing about CSS specificity. Most styling issues in these libraries are solved by a prop or class override, not custom CSS.
- **ESM/module errors**: when the user suggests a specific cause or restart, investigate that path immediately — check actual import paths, barrel exports, and file extensions before dismissing.
- **General rule**: state a diagnosis hypothesis before editing. Reproduce or inspect before patching. Do not apply speculative fixes in a loop.

## Parallel Execution

- Before spawning parallel agents, ALWAYS rebase/pull the base branch in each worktree (the release's integration branch, or `main` when there is none) to avoid stale-base conflicts (duplicate IPC handlers, schema entries, type collisions).
- After parallel merges, run a full `npm run lint && npm run typecheck` before declaring done.
- When analyzing cards for parallelization, check for file overlap in: IPC handler registrations (`src/main/ipc/`), shared types (`src/shared/`), settings schema, and preload bridge — serialize cards that touch the same files.

## Versioning &amp; Branches

Kleron follows loose semantic versioning, `MAJOR.MINOR.PATCH`, and is pre-1.0.

- **PATCH**: work inside an existing feature, or additions and tweaks to a feature still in development.
- **MINOR**: bumped when a larger feature is complete.
- **MAJOR**: 1.0 is not yet defined. Do not bump it.
- The version lives in `package.json` and `package-lock.json`. Bump both together with `npm version <x.y.z> --no-git-tag-version`, and commit the bump on its own as `chore: bump version to x.y.z`.

**Integration branches.** When a release gathers work from more than one person or feature:

- Agree on the target version first. One **integration branch** carries that release and its version bump.
- Feature and fix PRs target the integration branch, **not `main`**. Keep the integration branch fresh by merging `main` into it.
- Pre-releases on the integration branch carry an `-alpha.N` suffix while the release's first-phase cards are landing, then `-beta.N`, and `-rc.N` once it is a release candidate (`0.29.0-alpha.1`, `0.29.0-beta.3`, `0.29.0-rc.1`). Always put the dot before the number. Semver compares `beta10` and `beta2` as text, so without it `-beta10` sorts before `-beta2`, and update channels and "newest beta" lookups pick the wrong build.
- The integration branch's PR into `main` is the release. Tags on `main` are meant to trigger release builds; that CI/CD is not built yet (WS16).
- A PR that targets an integration branch does not bump the version itself unless it is the release's own patch bump. Check the version on `main` first, so a bump never collides with one already shipped.
- Branch names follow `<type>/<short-slug>` (`feat/`, `fix/`, `docs/`, `chore/`), matching Conventional Commit types.
- **Provider terms check:** before a release that touches an agent adapter, a usage reader or a provider integration, re-read `docs/provider-terms-audit.md` and check its quoted terms against each vendor's current ones. These terms change often. Record what changed in the audit.

**Current release line** (update as releases ship). Nightly builds come from the active integration branch named in the repo variable `NIGHTLY_BRANCH`, never from `main`. When the release line moves to a new integration branch, update the variable too: `gh variable set NIGHTLY_BRANCH --body <branch>`.

- **0.28.x**: shipped (0.28.2 is on `main`): the Hub and Spaces (WS35) on the UI 2.0 base. Further patches branch from `main` and are merged forward into the 0.29.0 integration branch.
- **0.29.x**: spec-to-ship kanban (WS43). Integration branch `ws43/integration`.
- **Toward 1.0**: menu and keyboard-shortcut polish. (Ouro, the loop builder, was removed in 0.26.x.)
- **Later**: theming and UI-scale refactor (accessibility, contrast).

## Workflow

- Commit after each logical unit using Conventional Commits (`type(scope): description`).
- Target the release's integration branch with PRs, and follow **Versioning &amp; Branches** for version bumps.
- Run `npm run lint && npm run typecheck` before declaring any phase complete.
- Frontload UI and TypeScript data shapes before dispatching agents on implementation tasks.
- Prefer incremental, reviewable changes — no sweeping refactors outside of scope.
- Each milestone should be self-contained and functional before moving to the next.

