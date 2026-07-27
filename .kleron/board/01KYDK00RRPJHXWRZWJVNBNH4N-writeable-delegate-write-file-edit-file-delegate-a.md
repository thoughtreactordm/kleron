---
taskId: 01KYDK00RRPJHXWRZWJVNBNH4N
title: 'Writeable delegate: write_file/edit_file + delegate.allowBash setting'
status: in-progress
priority: medium
labels:
  - artifacts
  - delegate
  - main
  - settings
  - ouro
workstream: WS14
workstreamId: WS14-10
effort: medium
order: 0
created: '2026-07-25T21:30:42.839Z'
updated: '2026-07-27T12:25:41.873Z'
---
Open the delegate up so cheap models can author artifacts (and do real work in Ouro loop nodes) instead of only reading. Spec: [[spec-artifacts]] §10.

`buildReadOnlyTools()` (`src/main/services/delegate/index.ts:60`) currently filters `CORE_TOOLS` by `!t.mutating`, which drops **three** tools — `write_file`, `edit_file` *and* `bash`. Only the first two should become unconditional.

### Scope
- `buildReadOnlyTools()` → `buildDelegateTools()`: include `write_file` + `edit_file` always. Both are already project-root-confined via `resolveInCwd` (`src/main/adapters/http-agentic/tools/coreTools.ts:17,137`), so the blast radius is the project, not the filesystem.
- `bash` gated on a new **off-by-default** `delegate.allowBash` settings key: `src/shared/settings/schema.ts` + `defaults.ts` + a control in the relevant `src/renderer/src/components/settings/` tab (per CLAUDE.md the schema alone doesn't surface in UI).
- **Rewrite the `kleron_delegate` tool description.** It currently promises *"It has read-only tools only (read file, grep, list dir, wiki read/search) — no writes or commands."* That becomes false the moment this lands. This is part of this card, not a follow-up — Codex obeys MCP tool descriptions faithfully, so a stale one actively misleads it.
- Audit the delegate's system prompt and any docs/wiki text making the same read-only claim.

### Why now
Beyond artifacts, this is what makes `DelegateExecutor` genuinely useful as an [[ouro]] loop node — a delegate that can edit files and (opt-in) run tests can serve as a real loop step and guard, not just a summarizer.

### Verify
- Delegate can write and edit within the project root; a path-escape attempt is rejected.
- `bash` is refused with a clear message while `delegate.allowBash` is off, and works once enabled.
- Setting persists across restart and appears in settings search.
- `grep` for stale "read-only" claims returns nothing in tool descriptions or prompts.
- Existing delegate tests updated; `npm run lint && npm run typecheck`.

### Lifecycle
**Serialize against WS14-2** — both touch tool catalogs. Gates WS14-11. Push → in-review.
