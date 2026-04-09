# AllUrBase — Claude Instructions

## Project Overview

AllUrBase is an Electron desktop IDE designed around a hybrid human+AI agentic workflow (Spec → Code → Review). It coordinates multiple LLM CLI agents (Claude Code, Cursor Composer) via WebSocket messaging, surfacing their activity in a unified UI.

## Stack

- **App shell**: Electron via `electron-vite` (v5)
- **UI framework**: Vue 3 (not Nuxt meta-framework — renderer only)
- **Component library**: `@nuxt/ui` v4.5 (used standalone in Vue 3)
- **Styling**: Tailwind CSS v4.2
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

## App Layout

- **Top Header**: Logo | File/Edit/View/Go menus | Centered view tabs (SPEC / CHAT / CODE) | Right: Terminal toggle + tabs
- **View Container**: Startup screen (fresh project) or active view content
- **File Explorer sidebar**: Toggled via shortcut or View menu; full height; resizable; Insights mode PoC
- **Terminal panel**: Multi-tab; PowerShell and Bash support

## Development Phases (reference)

- **Phase 0**: Project standup + manual layout scaffold *(complete)*
- **Phase 1**: Spec writing, chat agent, project open/close, terminals, single-agent SPEC→CODE flow *(complete)*
- **Phase 2**: Code Viewing, Editing, and Reviewing — Monaco editor, BottomBar, Version Control panel, project/recent project persistence *(complete)*
- **Phase 2.5**: QoL and Polish Pass #1 — File Explorer QoL, terminal UX improvements, git/VC UX improvements *(complete)*
- **Phase 2.75**: Settings Audit and Improvement — centralized settings.json, runtime Nuxt UI theming; WS-A (settings infrastructure) and WS-B (appearance/theme system) complete; WS-C–F (settings panels, shortcuts, JSON editing) deferred
- **Phase 2.9**: QoL Polish Pass #2 — Command palette, Ollama integration, terminal splits, terminal UX polish, Insights Mode *(active)*
- **Phase X**: Builder Mode — per-worktree dev-server preview sessions, CDP-attached `WebContentsView`, element picker, live edit, insights, Playwright verification, CHAT handoff *(active, runs in parallel with 2.9)*
- **Phase 3**: Interagent and Terminal communication and hand-off — orchestrator agent, Timeline as first-class panel

> **Alphabetical phases** (Phase X, Y, …) are parallel tracks that run alongside numbered phases. They don't displace the active numbered phase — both are worked on concurrently.

## Active Task Context

Two phases are active in parallel:

**Phase 2.9 — QoL Polish Pass #2**
- **Orchestration doc**: https://www.notion.so/327735a359b2819aa375ffc45b2e770d
- **Kanban**: https://www.notion.so/2a7f15705c414d2a8b04219f9b83c7e2

**Phase X — Builder Mode**
- **Orchestration doc**: https://www.notion.so/33c735a359b2814cb701d64e6e3abdc6
- **Kanban**: https://www.notion.so/e044fbed0c294ef09f00080342e6f1db
- **Branch convention**: `phasex/<workstream>-<short-slug>` (e.g. `phasex/wsa-preview-pty-url-detection`, `phasex/wsc-element-picker`)
- **Main-process root**: `src/main/builder/` (not `src/main/services/`) — resolved OQ#1 in WS-A spec

### Phase 3 Structure

Phase 3 uses a **three-tier** Notion structure: Orchestration Doc → Workstream Specs → Kanban Cards. Each kanban card references its parent workstream spec for architectural context. The orchestration doc contains cross-cutting decisions that apply to all workstreams.

**Workstreams** (in dependency order):
- **WS-A**: Stream Parser & Timeline Upgrade (Layer 0) — no deps
- **WS-B**: Git Worktree Service (Infra) — no deps
- **WS-C**: Orchestration Protocol (Layer 1) — depends on WS-A
- **WS-D**: Agent Registry & Spawn Overhaul (Infra) — depends on WS-B
- **WS-E**: App MCP Server (Layer 2) — depends on WS-C, WS-D
- **WS-F**: SDK Orchestrator & Chat (Layer 3) — depends on WS-A, WS-E
- **WS-G**: Cost Tracking & Guardrails (Cross-cutting) — depends on WS-A, WS-D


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
- Each phase should be self-contained and functional before moving to the next
