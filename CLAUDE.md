# AllUrBase — Claude Instructions

## Project Overview

AllUrBase is an Electron desktop **agentic command center** — a panel-based workspace where chat drives agent orchestration, terminals show execution, timelines provide observability, and a built-in wiki/kanban powers spec-driven workflows. It coordinates multiple LLM CLI agents (Claude Code, Cursor Composer) via WebSocket messaging, surfacing their activity in a unified UI.

> **Strategic pivot (Apr 2026):** AllUrBase pivoted from "editor-lite + agent harness" to the panel-based agentic command center described above. Monaco is retained as the **EditorPanel** (tabbed code editing inside a dockable panel); the Builder WYSIWYG pipeline and route-based code/review views are removed. See `docs/pivot/PIVOT.md` and the [Pivot — Strategic Direction](https://www.notion.so/344735a359b28130bce0d531fae28e0a) Notion page.

## Stack

- **App shell**: Electron 39 via `electron-vite` (v5)
- **UI framework**: Vue 3 (not Nuxt meta-framework — renderer only)
- **Component library**: `@nuxt/ui` v4.6 (used standalone in Vue 3)
- **Styling**: Tailwind CSS v4.2
- **Panel system**: Dockview v5 (`dockview-core` + `dockview-vue`)
- **Code editor**: Monaco Editor (in EditorPanel — tabbed, with diff mode and IntelliSense)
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
- **Settings UI**: Every new setting must also be wired into `src/renderer/src/views/Settings.vue` (computed getter/setter, template control, description) — the schema alone does not surface in the UI
- **Theme sync**: `useThemeSync` composable (initialized once in `App.vue`) is the canonical bridge for Nuxt UI → Monaco → xterm theme updates
- **Theme derivation**: Uses direct Tailwind palette hex lookup, not runtime CSS var / oklch resolution

## App Layout (target — M1)

- **Top Header**: Logo | File/View/Go menus | Layout preset selector (Planning / Building / Debugging / Review) | `+`
- **Panel layout**: Dockable panels arranged around an omnipresent **Chat** panel in the center column. Panels dock into left / right / bottom slots with tab stacking and drag-to-move.
- **Panel inventory**: ChatPanel (center, always-visible), FileExplorerPanel (left), TerminalPanel (bottom), TimelinePanel (right), GitPanel (right), MarkdownPanel (right), EditorPanel (right — tabbed Monaco with diff support)
- **No route-based views** — `/code`, `/review`, `/build`, `/spec` routes are removed; all features become panels. Only `/welcome` and `/settings` survive as routes.

## Milestones (pivot roadmap)

- **M1 — The Pivot** _(active)_ — Panel system, chat promotion, MarkdownPanel, EditorPanel (Monaco), external editor integration, view/builder cleanup
- **M2 — Context-Aware** _(planned)_ — Context cards, drag-to-chat, preview panel extraction, insights panel, picker → chat
- **M2.5 — QoL Polish** _(planned)_ — Command palette expansion, keyboard shortcut audit, settings cleanup aligned with panel flows
- **M3 — Self-Contained** _(planned)_ — Wiki panel (Obsidian-compat), kanban panel, `/task` commands, conversation persistence
- **M4 — Universal Agent** _(planned)_ — Agent profiles, orchestrator model, tool harness for local models, multi-root workspaces
- **M5 — Intelligence** _(future)_ — RAG over wiki + codebase, timeline replay, MCP client for local models

**Standing policy (from M2.5 onward):** every milestone must ship its own command palette entries, shortcut bindings, and settings keys alongside each feature — not deferred to a polish pass.

### Pre-pivot phases (historical reference)

Phases 0–2.75 shipped the editor-lite era and are complete. Phase 2.9 (QoL Polish #2) and Phase X (Builder Mode) were the last pre-pivot tracks; their completed work (command palette, Ollama, terminal splits, CDP/picker/insights infrastructure) is preserved. The in-flight Builder WYSIWYG pipeline (liveEditEngine, proposalStore, etc.) and route-based code/review views are removed in M1 — WS-F. Monaco is retained and evolved as the EditorPanel.

## Active Task Context

**M1 — The Pivot** _(active milestone)_

- **Strategic direction**: https://www.notion.so/344735a359b28130bce0d531fae28e0a
- **Orchestration doc**: https://www.notion.so/344735a359b281a2bbcec49881143094
- **Kanban**: https://www.notion.so/78cf00535f274ead83c5eeb726d5ca57
- **Branch convention**: `m1/<workstream>-<short-slug>` (e.g. `m1/wsa-spike-research`, `m1/wsb-panel-host`)
- **Workstreams** (in dependency order):
  - **WS-A**: Panel System Spike — evaluate docking libraries, build PoC _(complete)_
  - **WS-B**: Panel System Foundation — Dockview integration, layout store, presets _(complete)_
  - **WS-C**: Chat Promotion — omnipresent center panel _(complete)_
  - **WS-D**: MarkdownPanel — generalized spec editor for any .md file _(complete)_
  - **WS-E**: Editor Panel + External Editor + Shiki — Monaco in dockable panel, external editor fallback, Shiki previews _(current)_
  - **WS-F**: View Removal + Cleanup — delete old views/routes, builder WYSIWYG pipeline; Monaco/editor settings preserved _(pending)_

## Debugging Approach

- **Third-party UI components** (Dockview, Monaco, xterm, etc.): FIRST inspect the rendered DOM for injected classes/themes, THEN check the component's props/API for theme overrides, BEFORE theorizing about CSS specificity or cascade. Most styling issues in these libraries are solved by a prop or class override, not custom CSS.
- **ESM/module errors**: When the user suggests a specific cause or restart, investigate that path immediately — check actual import paths, barrel exports, and file extensions before dismissing.
- **General rule**: State a diagnosis hypothesis before editing. Reproduce or inspect before patching. Do not apply speculative fixes in a loop.

## Parallel Execution

- Before spawning parallel agents, ALWAYS rebase/pull main in each worktree to avoid stale-base conflicts (duplicate IPC handlers, schema entries, type collisions).
- After parallel merges, run a full `npm run lint && npm run typecheck` before declaring done.
- When analyzing cards for parallelization, check for file overlap in: IPC handler registrations (`src/main/ipc/`), shared types (`src/shared/`), settings schema, and preload bridge — serialize cards that touch the same files.

## Agent Integrations

- **Claude effort levels**: `low`, `medium`, `high`, `xhigh`, `max` — filter `max` out for OpenAI/Codex models.
- **CLI flags are brand-specific** — do NOT copy flags from one agent CLI (e.g. Hermes `-q`) to another (e.g. Codex). Verify each agent's actual flags before implementing.
- When adding new agent/model support, enumerate ALL options upfront — don't ship a partial list and wait for the user to notice missing ones.

## Workflow

Task work follows the **Global Task Protocol** defined in `~/.claude/CLAUDE.md`:

- Set card status → **In Progress** before writing any code
- Commit after each logical unit using Conventional Commits (`type(scope): description`)
- Run `/task-signoff` before marking complete — validates spec, lint, build, uncommitted changes
- Run `/task-review` after signoff passes — sets card to In Review
- `/task-done` is post-merge only, run by the user

**Project-specific principles:**

- Frontload UI and TypeScript data shapes before dispatching agents on implementation tasks
- Prefer incremental, reviewable changes — do not make sweeping refactors outside of scope
- Each milestone should be self-contained and functional before moving to the next
