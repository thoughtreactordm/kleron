---
taskId: 01M3J58XBXB7NKTKXT9CYY0QFP
title: >-
  Write the logging conventions: levels, tags and what must reach
  diagnostics.jsonl
status: backlog
priority: high
labels:
  - diagnostics
  - error-handling
  - docs
workstream: WS26
workstreamId: WS26-7
effort: small
order: 124
created: '2026-09-27T19:25:35.605Z'
updated: '2026-09-27T19:25:35.605Z'
---
**Do this first. WS26-8 and WS26-9 audit the whole app against these rules, so the rules need to exist before the audit starts.**

Right now each module picks its own level and wording. B0 QA hit the result: a data-loss signal written at `console.debug` never reached the log, and a single cause (dubious ownership) produced 311 error lines in about a second.

### Decide and document (AGENTS.md "Error Handling" / "Diagnostics")
- **Levels.** Say what each one means, given that the main-process console tee writes `log`/`info`/`warn`/`error` to `diagnostics.jsonl` and drops `debug`:
  - `debug`: expected noise only, never a failure.
  - `info`: state changes a tester would want to line up against, such as project open/close, window reload, spawns.
  - `warn`: degraded but recoverable, or data at risk.
  - `error`: a user action failed.
- **Structured records or console.** When to use `getDiagnosticsLog().record(...)` (main) or `diagEvent(...)` (renderer, WS26-6) with a tag, and when a prefixed `console.*` line is enough.
- **Tag namespace.** `area:event`, matching the existing `window:*`, `page:*`, `dock:health` and `terminal:spawn`. Keep a list of registered tags.
- **Repeats.** One line per distinct cause, with a count, instead of one per call. Follow the "report an unreadable repo once" fix (`fix/git-unreadable-repo`).
- **Swallowed errors.** A `catch {}` or `.catch(() => {})` needs a comment saying why the failure is expected. Otherwise it logs.
- **Context.** Failure lines carry the IDs needed to follow them: conversation, project root, IPC channel, tab ID.

### Acceptance
- [ ] Conventions merged into AGENTS.md, with examples.
- [ ] Decision recorded on whether to enforce the swallowed-error rule with a lint rule, and on what `console.debug` in `src/main` should mean.
- [ ] WS26-8 and WS26-9 link to the section.
