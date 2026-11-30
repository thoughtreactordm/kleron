# Kleron

`Kleron` is an Electron desktop **agentic command center** for solo developers — a panel-based workspace where chat drives agent orchestration, terminals show execution, and a built-in wiki/kanban powers spec-driven workflows. It coordinates multiple coding agents (Claude Code, Codex, Cursor, Ollama, OpenRouter, Kimi, and Google Antigravity/Gemini) through persistent CLI stream sessions and in-process agent loops, surfacing their activity in a unified UI.

## What It Does

- **Panel workspace** — Dockable panels (Dockview) arranged around a central Chat panel; panels dock into left/right/bottom slots with tab stacking, drag-to-move, and popout windows
- **Layout presets** — Switch between named layouts (Planning, Building, Debugging, Review) and save/restore custom presets
- **Chat-driven orchestration** — Multi-chat sidebar, SQLite-persisted conversations, diff and plan cards, permission prompts, usage HUD, background sub-agents, and in-flight turn replay across reloads
- **Agents panel** — Every running agent's reasoning, tool use, cost, and completion in one place
- **Wiki and Kanban** — Obsidian-compatible wiki and a kanban board stored in git-tracked `.kleron/`, with card kickoff straight into an agent
- **Editor** — Tabbed CodeMirror 6 editor with diff mode, Shiki previews, and LSP-backed IntelliSense from bundled language servers
- **Preview and Insights** — Embedded app preview with console and network inspection, element picking, and screenshot capture
- **Terminal** — Integrated PTY-backed terminals (xterm + `node-pty`)
- **Git** — Project git state, agent worktrees, and related actions
- **Artifacts and Media** — Agent-produced artifacts with version switching; image and media viewing
- **Speech** — Offline Piper text-to-speech and Whisper speech-to-text (binaries fetched at build time)
- **Kleron MCP server** — Exposes workspace, kanban, wiki, preview, and artifact tools to any connected agent
- **Diagnostics** — Structured main and renderer diagnostics log for crash and reload investigation (see `docs/DIAGNOSTICS.md`)

## Stack

- Electron 45 + `electron-vite` 6 (Vite 8)
- Vue 3 + Pinia
- TypeScript across main, preload, renderer, and shared code
- `@nuxt/ui` v4 as the renderer component library, Tailwind CSS v4
- Dockview (panel system)
- CodeMirror 6 (editor), Shiki (syntax highlighting)
- xterm + `node-pty`
- `better-sqlite3` (chat persistence); settings are a `settings.json` file managed by `SettingsService`
- `simple-git`
- `@modelcontextprotocol/sdk` (Kleron MCP server)
- Mermaid
- Piper and Whisper (speech, bundled at build)
- Vitest, Playwright, ESLint, Prettier

## Repository Layout

```text
src/
  main/       Electron main process: IPC handlers, agent adapters, services, PTY, git, LSP, speech
  preload/    contextBridge surface exposed to the renderer
  renderer/   Vue application: stores, components, composables (only /welcome remains a route)
  shared/     cross-process types, settings schema, adapters, panels, commands, stream events

packages/
  vite-plugin-source-map/   workspace package used by Builder Mode element picking

docs/
  0.9/          current milestone specs and design notes
  adapter/      runtime adapter contract
  bg-tasks/     background task design
  insights/     preview and insights panel notes
  pkm/          wiki and knowledge management notes
  pulls/        per-PR implementation writeups (the PR description convention)
  specs/        feature specs
  widgets/, widget-ideas/   widget system notes
  plans/, logs/, media/     local working folders (tracked as empty, contents ignored)
  _archive/     pre-0.9 material, including the original pivot doc
  DIAGNOSTICS.md

scripts/      build helpers (Piper/Whisper fetch, asar checks, LSP smoke test) and spikes
resources/    icons and macOS entitlements; Piper/Whisper binaries land here at build time
```

## Panel Inventory

| Panel     | Default slot            | Description                                  |
| --------- | ----------------------- | -------------------------------------------- |
| Chat      | Center (always visible) | Primary agent chat interface, multi-instance |
| Explorer  | Left                    | Project file tree                            |
| Terminal  | Bottom                  | PTY-backed terminals, multi-instance         |
| Agents    | Right                   | Running agents, reasoning, tool use, cost    |
| Git       | Right                   | Git state and worktree actions               |
| Markdown  | Right                   | Rendered markdown viewer                     |
| Wiki      | Right                   | Obsidian-compatible wiki, multi-instance     |
| Editor    | Right                   | CodeMirror editor with diff mode and LSP     |
| Preview   | Right                   | Embedded app preview                         |
| Media     | Right                   | Image and media viewer                       |
| Artifact  | Right                   | Agent-produced artifacts with versions       |
| Insights  | Right                   | Preview console and network inspection       |
| Wellbeing | Right                   | Hydration, posture, and break reminders      |
| Settings  | Right                   | Searchable settings                          |
| Kanban    | Right                   | Project board backed by `.kleron/`           |

Panel metadata lives in `src/shared/panels.ts`.

## Getting Started

### Prerequisites

- **Node.js 24 LTS or newer** (26 recommended) and npm 10 or newer. The repo is developed against Node 26 and npm 12. `package.json` declares `engines.node >=24` and `.npmrc` sets `engine-strict`, so `npm install` refuses anything older than 24. `.node-version` / `.nvmrc` pin 26, so fnm, nvm, and volta pick that up automatically.
- **Git** on your PATH.
- **A C++ toolchain is only needed if a prebuilt native binary is unavailable** for your platform: Visual Studio Build Tools on Windows, Xcode Command Line Tools on macOS, `build-essential` and Python 3 on Linux. `better-sqlite3` and `node-pty` normally install prebuilt binaries, and `postinstall` rebuilds `better-sqlite3` against Electron's ABI.
- PowerShell on Windows; `pwsh` is preferred when installed.
- Optional, detected at startup: the `claude`, `codex`, and Cursor `agent` CLIs on your PATH; the Antigravity desktop app for Gemini; an Ollama server for local models.

### Install

```bash
npm install
```

**npm 12 and dependency install scripts.** npm 12 blocks every dependency's install script by default and prints the list it skipped. Electron downloads its binary in a postinstall step, and `better-sqlite3`, `node-pty`, and `esbuild` build or fetch native code the same way, so a blocked install leaves `npm run dev` unable to start. The `allowScripts` field in `package.json` allowlists them. If npm reports skipped scripts after an install (for example after a dependency version bump), refresh the allowlist and reinstall:

```bash
npm approve-scripts
npm install
```

On npm 11.16 and later the field is advisory: scripts still run, and npm only warns about packages not yet listed. Older npm ignores the field entirely.

### Run In Development

```bash
npm run dev
```

Speech features are absent in dev until the binaries are fetched once:

```bash
npm run fetch:piper
npm run fetch:whisper
```

### Typecheck, Lint, Test

```bash
npm run typecheck
npm run lint
npm run test:run
```

### Build and Package

```bash
npm run build          # typecheck + electron-vite build
npm run build:unpack   # unpacked app in dist/<version>/ for local smoke testing
npm run build:win
npm run build:mac
npm run build:linux    # AppImage, Snap, Deb
```

Packaging fetches the platform's Piper and Whisper binaries, runs electron-builder, then `npm run smoke:lsp` to verify the bundled language servers start. `npm run check:asar` verifies the asar unpack list matches the language servers' dependency closure.

## Development Notes

- The renderer is a standard Vue 3 SPA, not a Nuxt app.
- Main and renderer communicate through preload-exposed IPC only; shared contracts live under `src/shared/`.
- The settings schema is `src/shared/settings/schema.ts` (a barrel over `types.ts`, `defaults.ts`, `metadata.ts`). Every new key must be added there and wired into the matching tab under `src/renderer/src/components/settings/`.
- Diagnostics are written to `logs/diagnostics.jsonl` under the app's user data directory; see `docs/DIAGNOSTICS.md`.
- Each PR gets a writeup in `docs/pulls/` following the existing files there.
- Project-scoped `.claude/` and `.planning/` are gitignored; keep personal agent config local.

## Current State

The 0.9 milestone (Project Management Layer) is active: wiki, kanban, `/task` commands, git-tracked project management, and agent orchestration. Completed milestones and the standing per-milestone policy are listed in `AGENTS.md`.

## Useful Commands

```bash
npm run dev
npm run dev:inspect
npm run typecheck
npm run lint
npm run format
npm run test
npm run test:run
npm run build
npm run build:unpack
npm run build:win
npm run build:mac
npm run build:linux
npm run fetch:piper
npm run fetch:whisper
npm run smoke:lsp
npm run check:asar
npm run seed:jumbo        # seed a large chat for performance testing
npm run audit:typography
```

## License and trademark

The source code is licensed under the [MIT License](LICENSE).

The Kleron™ name, logomark, icon, wordmark and visual identity are trademarks of Thought Reactor and are not covered by the MIT License. Forks distributed as separate products must remove the Kleron name and brand assets. Factual references such as "a fork of Kleron" or "based on Kleron" are permitted. See [TRADEMARK.md](TRADEMARK.md).

## Contributing Context

If you are making changes in this repo, read the local project guidance in `AGENTS.md` first. It contains the current architectural conventions, milestone status, workstream dependencies, and project-specific workflow expectations that are more detailed than this README. `CLAUDE.md` and `GEMINI.md` import it and add only tool-specific notes.
