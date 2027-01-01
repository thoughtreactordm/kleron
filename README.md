<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/kleron-logo-dark.svg" />
    <img src="docs/images/kleron-logo-light.svg" alt="Kleron" width="320" />
  </picture>
</p>

<p align="center"><strong>A workshop, not a factory.</strong></p>

Kleron is a development engine for people who write code. Work by hand, pair with an agent, or hand whole cards off, and move between them whenever you like. Whatever you hand off, you see every step, and nothing lands until you say so. You stay the engineer.

Kleron is a desktop app for Windows, Linux and macOS (Apple Silicon). It is pre-1.0 and under active development; the current release line is **0.30.x**.

> **Downloads:** there are no packaged releases yet. Release builds are being set up and will appear on [GitHub Releases](https://github.com/thoughtreactordm/kleron/releases). Until then, [build from source](#building-from-source).

![Kleron Hub with two live Spaces](docs/images/kleron-hero.png)

## Quick start

**Prerequisites:** Node.js 24+ (Node 26 recommended), npm, Git

```bash
git clone https://github.com/thoughtreactordm/kleron.git
cd kleron
npm install
npm run dev
```

The app opens in development mode. For speech features, see [Building from source](#building-from-source) below.

## What you get

**Work the way the task needs**

- **Chat or Editor Mode.** Keep a chat in the middle of the workspace, or put the editor there and bring agents in when you want them.
- **Dockable panels.** Editor, Terminal, Explorer, Git, Browser, Kanban, Wiki and the rest dock, tab and stack wherever you like. Built-in layout presets (Orchestration, Minimal, Writing, Designer, Agentic) get you started, and layouts can be saved.
- **Experience modes.** Lite, Nimble and Advanced each start you with a different set of panels and features. Every one of them can be switched on or off by hand.

**Agents you can see and steer**

- **Plan first, then ask.** Agents can propose a plan for you to approve, then ask before each edit or command: allow, always allow, or deny.
- **Diff cards.** Every edit shows up in the chat as a diff you can read as it's made.
- **Worktrees.** Agents can work in their own git worktree. You Apply the result, keep it on its branch, or discard it.
- **Context from anywhere.** Pick an element in Browser, a kanban card or a file, and it becomes context for the chat.
- **The Agents panel** shows every running agent's reasoning, tool use and cost in one place.

**The project lives in your repo**

- **Kanban and Wiki** are plain files in `.kleron/`, versioned with your code. The wiki is Obsidian-compatible. A card can be started straight into an agent, and the board has an Agent To Do column for work you hand off.
- **Hub and Spaces.** Keep several projects open as live Spaces, switch between them, and suspend or close the ones you're not using. The Hub's Needs you inbox collects everything waiting on you across them.

![Orchestration Space: Chat beside Kanban and Wiki](docs/images/kleron-space-orchestration.png)

![Designer Space in Editor Mode: Explorer, Editor and Insights](docs/images/kleron-space-designer.png)

**Familiars** (Advanced mode, off by default)

- Familiars are agents you give a domain to, such as docs or tests. They pick up cards in that domain and work in their own worktrees, inside hard lines enforced by git hooks, and their work comes back to you for review. They can reach you over Discord or ntfy. The Hub's Squad surface is where you meet and steer them.

**The rest of the workshop**

- **Editor:** tabbed CodeMirror 6 with diff view and IntelliSense from bundled language servers.
- **Terminal:** real PTY terminals (xterm.js and node-pty).
- **Git and History:** status, branches, worktrees and a commit graph.
- **Browser and Insights:** an embedded app browser with console and network inspection.
- **Prose:** a markdown writing surface alongside the wiki.
- **Checks:** run project verify commands from `.kleron/checks.json` and see results in the Checks panel.
- **Artifacts and Media:** agent-made mockups and documents with versions, and an image and media viewer.
- **Widgets** (Advanced): small panel gadgets with their own docs under `docs/widgets/`.
- **Speech** (off by default): offline text-to-speech with Piper and speech-to-text with Whisper.
- **Wellbeing** (off by default): break, posture and hydration reminders.
- **Keep awake** (optional): keep the machine awake while a chat turn or Familiar job is running.

## Agents and models

Kleron drives the agent CLIs you already have installed and signed in, and talks to model providers directly:

- **Agent CLIs:** Claude Code, Codex, Cursor, Kiro, Muse and Google Antigravity
- **Model providers:** Ollama (local models), OpenRouter, Vercel AI Gateway and Kimi

Installed CLIs are detected at startup. Kleron also runs an MCP server that gives connected agents tools for the workspace, kanban, wiki, browser and artifacts.

## Privacy and data

**Kleron itself has no central server and sends no telemetry.** The application does not relay, collect, or transmit any data on its own behalf. Chats are stored locally in SQLite under the app's data folder. Boards and wiki pages are files in your repo. No Kleron account is required.

**Agent providers have their own telemetry.** Each agent CLI and model provider (Claude Code, Codex, Cursor, OpenRouter, etc.) has its own terms of service and data handling. When you use these agents through Kleron, you are subject to those providers' terms—the same as running them directly in a terminal. Kleron does not modify or intercept their telemetry.

## Building from source

### Prerequisites

- **Node.js 24 or newer**, with npm. The repo is developed on Node 26 and npm 12, which `.node-version` and `.nvmrc` pin for fnm, nvm and Volta. `.npmrc` sets `engine-strict`, so `npm install` refuses Node older than 24.
- **Git** on your PATH.
- **A C++ toolchain**, only if a prebuilt native binary isn't available for your platform: Visual Studio Build Tools on Windows, Xcode Command Line Tools on macOS, or `build-essential` and Python 3 on Linux.
- **PowerShell** on Windows (`pwsh` is preferred when installed).
- **Optional:** the agent CLIs above (`claude`, `codex`, Cursor's `agent`, `kiro-cli`, `muse`, `agy`) and an Ollama server.

### Install and run

```bash
git clone https://github.com/thoughtreactordm/kleron.git
cd kleron
npm install
npm run dev
```

npm 12 runs dependency install scripts only for packages listed in `allowScripts` in `package.json` (Electron, `better-sqlite3`, `node-pty`, `esbuild` and a few more). If `npm install` warns that a script was blocked, usually after a dependency version bump, approve it and install again:

```bash
npm install-scripts ls                # see what was blocked
npm install-scripts approve <package>
npm install
```

Speech is missing in development until its binaries are fetched once:

```bash
npm run fetch:piper
npm run fetch:whisper
```

### Check and test

```bash
npm run lint        # ESLint, plus colour, typography and import-cycle audits
npm run typecheck   # main, renderer and packages
npm run test:run    # Vitest
```

CI runs all three on every pull request.

### Package

```bash
npm run build:linux   # AppImage, .deb and snap
npm run build:win     # NSIS installer
npm run build:mac     # Apple Silicon DMG, unsigned
npm run build:unpack  # unpacked app in dist/<version>/ for a quick check
```

Each packaging script fetches that platform's Piper and Whisper binaries, runs electron-builder, and then checks that every bundled language server starts (`npm run smoke:lsp`).

## Stack

Electron 45 with electron-vite and Vite 8 · Vue 3 and Pinia · TypeScript throughout · Nuxt UI v4 (as a Vue component library, not Nuxt) and Tailwind CSS v4 · Dockview · CodeMirror 6 and Shiki · xterm.js and node-pty · better-sqlite3 · simple-git · the MCP TypeScript SDK · Mermaid · Vitest and Playwright.

## Repository layout

```text
src/
  main/       Electron main process: IPC, agent adapters, services, terminals, git, language servers, speech
  preload/    the contextBridge API the renderer uses
  renderer/   the Vue app: components, stores, composables
  shared/     types and contracts shared across processes, including the settings schema
packages/
  vite-plugin-source-map/   maps Browser elements back to their source files
  widget-testing/           helpers for building and testing panel widgets
docs/         developer docs, brand images, widgets guides and design notes
scripts/      build helpers, checks and design mocks
resources/    app icons and packaging resources; Piper and Whisper binaries land here
.kleron/      Kleron's own kanban board and wiki for this project
```

## Contributing

Read [`AGENTS.md`](AGENTS.md) first. It is the source of truth for the architecture, conventions, versioning and branch workflow, for people and coding agents alike. `CLAUDE.md` and `GEMINI.md` import it and only add tool-specific notes.

In short:

- The renderer talks to the main process only through the preload bridge; shared types live in `src/shared/`.
- UI is built from Nuxt UI components rather than custom CSS.
- Commits follow Conventional Commits.
- Pull requests target the current release's integration branch, not `main`, and need a green CI check.

Bug reports and ideas are welcome in [Issues](https://github.com/thoughtreactordm/kleron/issues). When reporting a crash or a reload problem, attach `logs/diagnostics.jsonl` from the app's data folder ([`docs/DIAGNOSTICS.md`](docs/DIAGNOSTICS.md) explains where to find it).

## License and trademark

The source code is licensed under the [MIT License](LICENSE). The Kleron™ name and brand assets are trademarks of Thought Reactor and are not covered by the MIT License. See [TRADEMARK.md](TRADEMARK.md) for the complete trademark policy.
