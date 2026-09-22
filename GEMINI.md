# Kleron — Gemini CLI / Antigravity Instructions

@AGENTS.md

All project guidance lives in `AGENTS.md` (imported above, and also discovered directly by Antigravity). Edit rules there, not here. This file holds only what is specific to Gemini CLI and Antigravity.

## Gemini CLI specifics

- `.gemini/settings.json` registers the Nuxt UI MCP as `nuxt-ui-remote` (`https://ui.nuxt.com/mcp`). Run `/mcp` to confirm the server is connected before doing UI work.
- `AGENTS.md` is pulled in by the `@AGENTS.md` import above; do not also list it in `context.fileName`, or it loads twice.
- MCP tools are exposed under the server name, e.g. `nuxt-ui-remote` → `get-component`. They are not prefixed `mcp__` — that is Claude Code's naming.

## Antigravity specifics

- Antigravity reads `AGENTS.md` and this file directly, so keep this file minimal and put rules in `AGENTS.md`.
- File links in chat: follow the rule in `AGENTS.md` — always use workspace-relative paths (e.g. `src/file.ts` or `[file.ts](src/file.ts)`), NEVER `file:///` URIs, absolute local paths, or `%20` encodings.
- Add the Nuxt UI MCP through the Antigravity MCP store or `mcp_config.json` (HTTP, `https://ui.nuxt.com/mcp`); project-level `.gemini/settings.json` does not apply to Antigravity.
- Per-concern rules and workflows belong in `.agents/rules/` and `.agents/workflows/`; the existing `.agents/skills/` directory is shared with Codex.
