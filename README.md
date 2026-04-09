# allUrBase

`allUrBase` is an Electron desktop app for an AI-centric, spec-driven coding workflow. The app is organized around a human + agent loop that moves from `Spec` to `Chat`, `Code`, `Review`, and `Build`, with terminals, git context, and project tooling available in the same shell.

This repository started from an Electron/Vue scaffold, but it is now a purpose-built desktop IDE-lite rather than a generic template app.

## What It Does

- Open a local project folder and persist recent projects
- Write and manage specs in a markdown-first workflow
- Chat with local and CLI-backed coding agents
- View and edit project files in Monaco-based code views
- Review agent output and structured handoff data
- Inspect git state and work with isolated git worktrees
- Run integrated terminal sessions with PTY support
- Track agent reasoning, tool use, cost, and completion in a timeline
- Launch Builder Mode preview sessions for supported projects
- Use local Ollama models as an in-app chat backend

## Stack

- Electron + `electron-vite`
- Vue 3 + Vue Router + Pinia
- TypeScript across main, preload, renderer, and shared code
- `@nuxt/ui` v4 as the renderer component library
- Tailwind CSS v4
- Monaco Editor
- xterm + `node-pty`
- `simple-git`
- `electron-store`
- Ollama HTTP integration

## Repository Layout

```text
src/
  main/       Electron main process, IPC handlers, PTY, git, Builder Mode
  preload/    contextBridge surface exposed to the renderer
  renderer/   Vue application, stores, views, components, composables
  shared/     cross-process types, schemas, commands, stream event contracts

docs/
  pulls/      implementation notes and workstream writeups
  specs/      planning and feature specs
  ideas/      longer-horizon product notes
  details/    focused implementation details

scripts/      utility and spike scripts
resources/    app assets such as icons
```

## Main Screens

- `Welcome`: open a project or reopen a recent one
- `Spec`: spec authoring and tabbed markdown editing
- `Chat`: agent chat UI, slash commands, and Ollama-backed conversations
- `Code`: project file viewing and editing
- `Review`: review-oriented output surfaced from agent runs
- `Version Control`: project git state and related actions
- `Build`: Builder Mode preview and support detection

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
- Builder Mode is under active development and lives primarily under `src/main/builder/`
- The repo includes a substantial amount of product and implementation context in `docs/`

## Current State

The app already includes the core multi-panel IDE shell, project persistence, PTY terminals, git integration, worktree support, settings infrastructure, agent stream parsing, and early Builder Mode support.

Some areas are still actively evolving, especially:

- Builder Mode preview workflows
- Multi-agent orchestration and handoff UX
- Settings surface area and quality-of-life polish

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

If you are making changes in this repo, read the local project guidance in `CLAUDE.md` first. It contains the current architectural conventions, phase status, and project-specific workflow expectations that are more detailed than this README.
