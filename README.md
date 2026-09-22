# Kleron

`Kleron` is an Electron desktop **agentic command center** — a panel-based workspace where chat drives agent orchestration, terminals show execution, timelines provide observability, and a built-in wiki/kanban powers spec-driven workflows. It coordinates multiple LLM CLI agents (Claude Code, Cursor Composer) via WebSocket messaging, surfacing their activity in a unified UI.

> **Note:** This project recently pivoted from an editor-lite IDE to the panel-based command center described above. See `docs/pivot/PIVOT.md` for full context.

## What It Does

- **Panel workspace** — Dockable panels arranged around a central Chat panel; panels dock into left/right/bottom slots with tab stacking
- **Layout presets** — Switch between named layouts (Planning, Building, Debugging, Review) and save/restore custom presets
- **Chat-driven orchestration** — Chat with local and CLI-backed coding agents; file references open inline in EditorPanel
- **EditorPanel** — Shiki-based code preview, Monaco editing with TypeScript IntelliSense and Prettier formatting, and a diff sub-mode
- **External editor integration** — Open files in your preferred external editor from the file explorer or chat
- **Terminal** — Integrated PTY-backed terminal sessions
- **Git** — Project git state, worktree support, and related actions
- **Timeline** — Agent reasoning, tool use, cost, and completion tracking
- **File explorer** — Navigate project files; click to preview in EditorPanel or open externally
- **Project persistence** — Open a local project folder and reopen recent projects
- **Ollama** — Local model chat via the Ollama HTTP API (optional)

## Stack

- Electron + `electron-vite`
- Vue 3 + Vue Router + Pinia
- TypeScript across main, preload, renderer, and shared code
- `@nuxt/ui` v4 as the renderer component library
- Tailwind CSS v4
- Monaco Editor (with TypeScript language service)
- Shiki (syntax highlighting)
- xterm + `node-pty`
- `simple-git`
- `electron-store`
- Ollama HTTP integration

## Repository Layout

```text
src/
  main/       Electron main process, IPC handlers, PTY, git
  preload/    contextBridge surface exposed to the renderer
  renderer/   Vue application, stores, views, components, composables
  shared/     cross-process types, schemas, commands, stream event contracts

docs/
  pivot/      strategic pivot documentation
  pulls/      implementation notes and workstream writeups
  specs/      planning and feature specs
  ideas/      longer-horizon product notes
  details/    focused implementation details

scripts/      utility and spike scripts
resources/    app assets such as icons
```

## Panel Inventory

| Panel             | Default slot            | Description                                |
| ----------------- | ----------------------- | ------------------------------------------ |
| ChatPanel         | Center (always visible) | Primary agent chat interface               |
| FileExplorerPanel | Left                    | Project file tree                          |
| EditorPanel       | Right                   | Shiki preview + Monaco editing + diff mode |
| TerminalPanel     | Bottom                  | PTY-backed terminal                        |
| TimelinePanel     | Right                   | Agent timeline and observability           |
| GitPanel          | Right                   | Git state and worktree actions             |
| MarkdownPanel     | Right                   | Rendered markdown viewer                   |

## Getting Started

### Prerequisites

- Node.js and npm
- Git available on your PATH
- PowerShell on Windows; `pwsh` is preferred when installed
- Ollama is optional, but required for local model chat features

### Install

```bash
npm install
```

### Run In Development

```bash
npm run dev
```

### Typecheck And Lint

```bash
npm run typecheck
npm run lint
```

### Build

```bash
npm run build
```

### Package

```bash
# Windows
npm run build:win

# macOS
npm run build:mac

# Linux
npm run build:linux
```

## Development Notes

- The renderer is a standard Vue SPA, not a Nuxt app
- Main and renderer communicate through preload-exposed IPC only
- Shared contracts and settings schemas live under `src/shared/`
- The canonical settings schema is `src/shared/settings/schema.ts`
- Every new settings key must be added to `schema.ts` AND wired into `src/renderer/src/views/Settings.vue`
- The repo includes substantial product and implementation context in `docs/`

## Current State

The panel workspace, layout presets (built-in and custom), EditorPanel (Shiki preview, Monaco with TypeScript IntelliSense and Prettier, diff mode), external editor integration, PTY terminals, file explorer, git integration, worktree support, settings infrastructure, agent stream parsing, and Ollama chat are all functional.

Active development (M1 — The Pivot):

- Panel docking system (WS-B)
- Chat promotion to primary interface (WS-C)
- MarkdownPanel (WS-D)
- Removal of pre-pivot views and Builder Mode infrastructure (WS-F)

## Useful Commands

```bash
npm run dev
npm run lint
npm run typecheck
npm run build
npm run build:win
npm run build:mac
npm run build:linux
```

## Contributing Context

If you are making changes in this repo, read the local project guidance in `AGENTS.md` first. It contains the current architectural conventions, milestone status, workstream dependencies, and project-specific workflow expectations that are more detailed than this README. `CLAUDE.md` and `GEMINI.md` import it and add only tool-specific notes.
