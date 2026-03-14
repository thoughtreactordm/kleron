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

## App Layout

- **Top Header**: Logo | File/Edit/View/Go menus | Centered view tabs (SPEC / CHAT / CODE) | Right: Terminal toggle + tabs
- **View Container**: Startup screen (fresh project) or active view content
- **File Explorer sidebar**: Toggled via shortcut or View menu; full height; resizable; Insights mode PoC
- **Terminal panel**: Multi-tab; PowerShell and Bash support

## Development Phases (reference)

- **Phase 0**: Project standup + manual layout scaffold
- **Phase 1**: Chat agent, project folder open/close, terminals, single-agent SPEC→CODE flow
- **Phase 2**: Monaco editor in Code View
- **Phase 3**: Git/version control panel
- **Phase 4**: Inter-agent orchestration and WebSocket handoff layer

## Active Task Context

- **Phase**: Phase 2 — Code Viewing, Editing, and Reviewing
- **Orchestration doc**: https://www.notion.so/321735a359b281fb9ab5c24663d45a89
- **Kanban**: https://www.notion.so/239aece6545c408ea4907d7fe2a1150e

## Workflow Principles

- Frontload UI and TypeScript data shapes before dispatching agents on implementation tasks
- Prefer incremental, reviewable changes — do not make sweeping refactors outside of scope
- Each phase should be self-contained and functional before moving to the next
