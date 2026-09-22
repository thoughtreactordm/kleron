# Kleron — Claude Code Instructions

@AGENTS.md

All project guidance lives in `AGENTS.md` (imported above). Edit rules there, not here. This file holds only what is specific to Claude Code.

## Claude Code specifics

- The Nuxt UI MCP is registered in `.mcp.json` as `nuxt-ui-remote`; its tools appear as `mcp__nuxt-ui-remote__<tool>` (e.g. `mcp__nuxt-ui-remote__get-component`). If the server is not listed by `/mcp`, approve it when prompted or run `claude mcp add --transport http nuxt-ui-remote https://ui.nuxt.com/mcp`.
- Project-scoped `.claude/` (commands, skills, settings) is gitignored — keep personal Claude config there, not in tracked files.
