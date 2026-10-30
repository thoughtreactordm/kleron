---
taskId: 01M66WK2B4QH9QYEZY1FJSVHK9
title: >-
  Fewer approvals: MCP read verbs are auto on any server, plus a per-server
  trust list on project access
status: todo
priority: high
labels:
  - familiar
  - security
  - ui
  - p2.8
workstream: WS31
workstreamId: WS31-67
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
effort: high
order: 31
created: '2026-10-30T17:09:17.793Z'
updated: '2026-10-30T17:09:33.635Z'
---
Spec: [[spec-familiar]] §6 (amended 2026-10-30).

## Why
Familiar asks for approval far too often. Root cause (`src/main/familiar/policy/classify.ts`): after the claude.ai connector table and Kleron tools, `if (call.mcp || MCP_NAME.test(call.tool)) return 'unknown'`. `unknown` is `ask` and can't be overridden (`tiers.ts`; the access save path refuses it; `FamiliarPolicy.vue` says "Unknown tools always ask"). Grants are one-shot on the exact input hash (`gate.ts`), so `mcp__nuxt-ui-remote__get-component` asks again for every component name. Read-only documentation lookups shouldn't need you.

## Change
- **Read verbs.** For any MCP tool not otherwise classified, parse `mcp__<server>__<tool>` and class the tool as `read` (auto) when its name starts with a read verb: `get`, `list`, `search`, `read`, `fetch`, `query`, `describe`, `find`, `lookup`, `show`, `view` (`-` or `_` separators, case-insensitive). Anything else stays `unknown`. The connector table's explicit classes still come first, so Gmail, Calendar and Notion writes are unchanged.
- **Per-server trust list.** `ProjectAccess` gains `trustedMcp: Array<{ server: string; level: 'read' | 'all' }>`:
  - `read`: every tool on the server is `read` (auto), whatever its name. For docs servers whose tool names don't follow the verb convention.
  - `all`: every tool on the server is `auto + report` (shows in the feed, no approval).
  - Directives may only narrow it (drop a server, or lower `all` to `read`), per SK6. Adding a server or raising a level from steering is a loosen proposal.
  - The trust list never reaches the hard-coded `never` set or the outward classes (`push`, `open-pr`, `merge`, `comment`, `send`, `money`, `config`): a claude.ai connector send stays `send`, and the connector table is never overridden by it.
- **UI.** The project access form gets a "Trusted MCP servers" list: a `USelectMenu` of server names Kleron knows (from the project's `.mcp.json`, the agent's MCP config, and servers seen in past runs' events) plus free entry, each with its level. The Policy tab shows the list and explains the read-verb rule; "Unknown tools always ask" becomes "Other unknown tools ask".
- **Approval card hint.** An approval for an `unknown` MCP tool offers **Trust <server>…**, which opens a loosen proposal (Approve to apply).
- **Tests.** `classify` cases for read verbs, non-read verbs, connector precedence, both trust levels, and directive narrowing.

## Acceptance
- A Familiar run that looks up five Nuxt UI components raises no approvals.
- A non-read tool on an untrusted server still asks; trusting the server at `all` makes it auto + report.
- Lint, typecheck and tests pass.
