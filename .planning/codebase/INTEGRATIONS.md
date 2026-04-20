# Integrations

## External APIs

None currently integrated. The application is designed with future support for:

- **LLM Agents** — Architecture prepared for multi-agent orchestration via WebSocket (Claude Code, Cursor Composer, etc.)
- **External language models** — Settings schema includes support for model configuration (references in Phase 3 planning suggest Ollama, Anthropic, OpenAI as planned)

## Databases

- **No remote database** — Application uses local file-based persistence only
- **electron-store** (11.0.2) — Simple key-value store for application state (e.g., project paths, recent projects, settings)
- **Local file system** — Project files stored locally; git repositories managed locally via `simple-git`

## Authentication

- **No auth system** — Desktop application without user authentication
- **Future: SSH keys** — Git operations may eventually require SSH key management for remote repository access (not yet implemented)

## Git Integration

- **simple-git** 3.33.0 — All git operations are local to the filesystem
  - Fetch, pull, push operations (requires pre-configured remote origin)
  - Commit, branch, rebase, merge operations
  - File staging/unstaging
  - Log retrieval
  - No OAuth or token-based authentication (uses system git credentials)

## Terminal Integration

- **node-pty** 1.1.0 — Pseudo-terminal spawning
- **xterm** 5.3.0 + **@xterm/addon-fit** — Terminal emulation in the UI
- **Shell support**: PowerShell 7+ (pwsh), PowerShell 5.1 (powershell.exe) on Windows; Bash on Unix-like systems
- **No remote shell execution** — All terminals are local

## File System Integration

- **Node.js fs module** — Local file system access
  - File read/write operations
  - Directory creation/deletion
  - File watching for live updates (fs.watch on .git/HEAD, .git/index for git status sync)
  - Path validation to prevent directory traversal attacks

## Code Editor Integration

- **Monaco Editor** 0.55.1
- **Custom JSON schema** — Settings.json validation via Monaco schema registration
- **Editor themes** — monaco-themes + custom theme loading from settings
- **No LSP server** — No language server protocol integration (client-side syntax highlighting only)

## Theme & Styling

- **Nuxt UI component library** — Runtime theming via Vue plugins
- **Tailwind CSS** — Direct hex color lookup from Tailwind palette (amber, stone neutrals)
- **No runtime CSS variables** — Theme colors derived directly from Tailwind palette, not via oklch or CSS vars
- **Dark mode only** — No light mode or color mode toggle system

## External Services

- **No external services** — Application is self-contained
- **No analytics** — No telemetry or usage tracking
- **No crash reporting** — No error reporting service
- **No package registries** — npm/package dependencies are build-time only; no runtime package resolution

## Future Integration Points (from Codebase Comments)

Based on Phase 3 planning documents referenced in CLAUDE.md:

- **WS-A: Stream Parser & Timeline** — Prepare for structured output parsing from agents
- **WS-B: Git Worktree Service** — Git worktree management infrastructure
- **WS-C: Orchestration Protocol** — Agent-to-app communication protocol
- **WS-D: Agent Registry & Spawn** — Multi-agent lifecycle management
- **WS-E: App MCP Server** — MCP (Model Context Protocol) server running in the app
- **WS-F: SDK Orchestrator & Chat** — Orchestration of multiple agents with unified chat interface
- **WS-G: Cost Tracking & Guardrails** — LLM usage monitoring and budget controls

## Platform-Specific Details

- **Windows**:
  - Uses Title Bar Overlay (native window controls)
  - PowerShell preference for terminals
  - Icon generation via `electron-builder`
- **macOS**:
  - Uses native traffic lights (window controls)
  - Bash for default shell
  - Application bundling via `electron-builder`
- **Linux**:
  - Standard window controls
  - Bash for default shell
  - Package creation via `electron-builder`
