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
- Pre-releases on the integration branch carry an `-alphaN` suffix while the release's first-phase cards are landing, then `-betaN` until the release is ready.
- The integration branch's PR into `main` is the release. Tags on `main` are meant to trigger release builds; that CI/CD is not built yet (WS16).
- A PR that targets an integration branch does not bump the version itself unless it is the release's own patch bump. Check the version on `main` first, so a bump never collides with one already shipped.
- Branch names follow `<type>/<short-slug>` (`feat/`, `fix/`, `docs/`, `chore/`), matching Conventional Commit types.
- **Provider terms check:** before a release that touches an agent adapter, a usage reader or a provider integration, re-read `docs/provider-terms-audit.md` and check its quoted terms against each vendor's current ones. These terms change often. Record what changed in the audit.

**Current release line** (update as releases ship):

- **0.27.x**: shipped (0.27.5 is on `main`). Further patches branch from `main` and are merged forward into the 0.28.0 integration branch.
- **0.28.x**: the Hub and Spaces (WS35) on the UI 2.0 base (spaced panels, the `surface.canvas` token). Integration branch `0-28-0/integration`. 0.28.0 ships with WS35 P2 (live spaces), not just P1, so it stays `-alphaN` at least until the P2 cards land, then moves to `-betaN`.
- **Toward 1.0**: menu and keyboard-shortcut polish. (Ouro, the loop builder, was removed in 0.26.x.)
- **Later**: theming and UI-scale refactor (accessibility, contrast).

## Workflow

- Commit after each logical unit using Conventional Commits (`type(scope): description`).
- Target the release's integration branch with PRs, and follow **Versioning &amp; Branches** for version bumps.
- Run `npm run lint && npm run typecheck` before declaring any phase complete.
- Frontload UI and TypeScript data shapes before dispatching agents on implementation tasks.
- Prefer incremental, reviewable changes — no sweeping refactors outside of scope.
- Each milestone should be self-contained and functional before moving to the next.

