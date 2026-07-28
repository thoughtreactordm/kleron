# Kleron — Claude Instructions

## Project Overview

Kleron is an Electron desktop **agentic command center** — a panel-based workspace where chat drives agent orchestration, terminals show execution, and a built-in wiki/kanban powers spec-driven workflows. It coordinates multiple LLM CLI agents (Claude Code, Cursor Composer) via WebSocket messaging, surfacing their activity in a unified UI.

## Stack

- **App shell**: Electron 39 via `electron-vite` (v5)
- **UI framework**: Vue 3 (not Nuxt meta-framework — renderer only)
- **Component library**: `@nuxt/ui` v4.6 (used standalone in Vue 3)
- **Styling**: Tailwind CSS v4.2
- **Panel system**: Dockview v5 (`dockview-core` + `dockview-vue`)
- **Code editor**: CodeMirror 6 (in EditorPanel — tabbed, with diff mode and LSP-backed IntelliSense)
- **Syntax highlighting**: Shiki v4 (inline previews in chat/explorer)
- **Terminal**: xterm.js 5 + node-pty
- **Routing**: Vue Router v4
- **Language**: TypeScript throughout (main, preload, renderer)
- **Linting/formatting**: ESLint + Prettier

## Project Structure

```
src/
  main/       # Electron main process (Node/Electron APIs)
  preload/    # Preload scripts (contextBridge)
  renderer/   # Vue 3 app (everything UI-related lives here)
```

## MCP Servers

- **`mcp__nuxt-ui-remote`**: Nuxt UI MCP — use this to look up component docs, examples, props, and composables before building or modifying UI. Tools: `list-components`, `get-component`, `get-component-metadata`, `get-example`, `search-components-by-category`, `get-documentation-page`, etc.

## Key Conventions

- **No Nuxt meta-framework** — do not use Nuxt-specific APIs, SSR, or auto-imports that rely on Nuxt runtime. Use `@nuxt/ui` components directly as a Vue component library.
- **Renderer is a standard Vue 3 SPA** — Vue Router handles navigation between views.
- **Main process is isolated** — IPC via contextBridge/preload only; never import renderer code in main or vice versa.
- Keep components focused and composable. Prefer small, single-responsibility components.
- Do not over-engineer. Only build what the current phase requires.

### Settings & Theming (established Phase 2.75)

- **Settings consumer**: Use `useSettingsStore` (Pinia) in renderer — `useSettings` and `useEditorSettings` are deleted
- **Settings source of truth**: `src/shared/settings/schema.ts` — all new settings keys must be added here first
- **Settings UI**: Every new setting must also be wired into the appropriate tab component in `src/renderer/src/components/settings/` (computed getter/setter, template control, description) — the schema alone does not surface in the UI
- **Theme sync**: `useThemeSync` composable (initialized once in `App.vue`) is the canonical bridge for Nuxt UI → CodeMirror → xterm theme updates
- **Theme derivation**: Uses direct Tailwind palette hex lookup, not runtime CSS var / oklch resolution

## App Layout

- **Top Header**: Logo | File/View/Go menus | Layout preset selector (Planning / Building / Debugging / Review) | `+`
- **Panel layout**: Dockable panels arranged around an omnipresent **Chat** panel in the center column. Panels dock into left / right / bottom slots with tab stacking and drag-to-move.
- **Panel inventory**: ChatPanel (center, always-visible), FileExplorerPanel (left), TerminalPanel (bottom), AgentsPanel (right), GitPanel (right), MarkdownPanel (right), EditorPanel (right — tabbed CodeMirror with diff support), PreviewPanel (right), InsightsPanel (right), WellbeingPanel, SettingsPanel, DynamicTimerPanel
- **No route-based views** — all features are panels. Only `/welcome` survives as a route.

## Milestones

- **M1 — The Pivot** _(complete)_ — Panel system (Dockview), chat promotion, MarkdownPanel, EditorPanel (Monaco), external editor integration, view/builder cleanup
- **M2 — Context-Aware** _(complete)_ — Context cards, drag-to-chat, preview panel extraction, insights panel, picker → chat
- **M2.5 — QoL Polish** _(complete)_ — Command palette expansion, keyboard shortcut audit, settings cleanup aligned with panel flows
- **M3 — Upgraded Chat** _(complete)_ — SQLite persistence, multi-chat sidebar, diff cards, plan cards, skill suggestions, permission prompts, context card improvements, usage HUD, AgentsPanel (replacing Timeline)
- **Speech I/O** _(complete)_ — Piper TTS (Phase 1, bundled binary) + Whisper STT (Phase 2, GGML model on-demand)
- **MX — CLI Transport** _(complete)_ — Persistent `--input-format stream-json` Claude sessions replacing one-shot `-p` invocations
- **0.9 — Project Management Layer** _(active)_ — Wiki panel (Obsidian-compat), kanban panel, `/task` commands, git-tracked project management, agent orchestration
- **1.0 RC — Self-Contained & Shippable** _(planned)_ — All core panels stable, PM layer functional, no critical gaps

**Standing policy (from M2.5 onward):** every milestone must ship its own command palette entries, shortcut bindings, and settings keys alongside each feature — not deferred to a polish pass.


## Active Task Context

**0.9 — Project Management Layer** _(active milestone)_

- **Spec**: _(to be written)_
- **Branch convention**: `0.9/<phase>-<short-slug>`
- **Completed milestones**: M1, M2, M2.5, M3, Speech I/O, MX
- **Scope**: Wiki panel (Obsidian-compat), kanban panel, `/task` commands, git-tracked project management, agent orchestration

## Debugging Approach

- **Third-party UI components** (Dockview, CodeMirror, xterm, etc.): FIRST inspect the rendered DOM for injected classes/themes, THEN check the component's props/API for theme overrides, BEFORE theorizing about CSS specificity or cascade. Most styling issues in these libraries are solved by a prop or class override, not custom CSS.
- **ESM/module errors**: When the user suggests a specific cause or restart, investigate that path immediately — check actual import paths, barrel exports, and file extensions before dismissing.
- **General rule**: State a diagnosis hypothesis before editing. Reproduce or inspect before patching. Do not apply speculative fixes in a loop.

## Parallel Execution

- Before spawning parallel agents, ALWAYS rebase/pull main in each worktree to avoid stale-base conflicts (duplicate IPC handlers, schema entries, type collisions).
- After parallel merges, run a full `npm run lint && npm run typecheck` before declaring done.
- When analyzing cards for parallelization, check for file overlap in: IPC handler registrations (`src/main/ipc/`), shared types (`src/shared/`), settings schema, and preload bridge — serialize cards that touch the same files.

## Agent Integrations

- **Claude effort levels**: `low`, `medium`, `high`, `xhigh`, `max`, `ultracode` — `max` and `ultracode` are Claude-only (filtered out for non-Claude brands).
- **CLI flags are brand-specific** — do NOT copy flags from one agent CLI (e.g. Hermes `-q`) to another (e.g. Codex). Verify each agent's actual flags before implementing.
- When adding new agent/model support, enumerate ALL options upfront — don't ship a partial list and wait for the user to notice missing ones.

## Workflow

- Commit after each logical unit using Conventional Commits (`type(scope): description`)
- Run `npm run lint && npm run typecheck` before declaring any phase complete

**Project-specific principles:**

- Frontload UI and TypeScript data shapes before dispatching agents on implementation tasks
- Prefer incremental, reviewable changes — do not make sweeping refactors outside of scope
- Each milestone should be self-contained and functional before moving to the next
