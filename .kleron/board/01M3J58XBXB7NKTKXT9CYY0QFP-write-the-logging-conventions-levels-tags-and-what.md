---
taskId: 01M3J58XBXB7NKTKXT9CYY0QFP
title: >-
  Write the logging conventions: levels, tags and what must reach
  diagnostics.jsonl
status: in-review
priority: high
labels:
  - diagnostics
  - error-handling
  - docs
workstream: WS26
workstreamId: WS26-7
order: 6
created: '2026-09-27T19:25:35.605Z'
updated: '2026-11-29T23:02:10.232Z'
---
**Do this first. WS26-8 and WS26-9 audit the whole app against these rules, so the rules need to exist before the audit starts. The renderer half of the rules depends on WS26-6, which adds the `diagEvent` helper they point to.**

Right now each module picks its own level and wording. B0 QA hit the result: a data-loss signal written at `console.debug` never reached the log, and a single cause (dubious ownership) produced 311 error lines in about a second.

### Decide and document (AGENTS.md, a new "Diagnostics" subsection next to "Error Handling")
- **Levels.** Say what each one means, given that the main-process console tee (`src/main/diagnostics/mainDiagnostics.ts`) writes `log`/`info`/`warn`/`error` to `diagnostics.jsonl` and drops `debug`:
  - `debug`: expected noise only, never a failure. `src/main` has 3 `console.debug` calls, all language-server chatter (`LanguageServerService.ts`, `lsp/transport.ts`), which fits this meaning.
  - `info`: state changes a tester would want to line up against, such as space open/show/hide/suspend/close, window reload, spawns.
  - `warn`: degraded but recoverable, or data at risk.
  - `error`: a user action failed.
- **Structured records or console.** When to use `getDiagnosticsLog().record({ src, level, tag, msg, data })` (main) or `diagEvent(...)` (renderer, added in WS26-6, which reports over IPC through `src/main/ipc/diagnosticsHandlers.ts`) with a tag, and when a prefixed `console.*` line is enough. Terminal spawn is the example of the second case today: `[terminal:spawn]` in `src/main/terminal/TerminalManager.ts` is only a console prefix, not a recorded tag.
- **Tag namespace.** `area:event`. Register the tags that exist today:
  - `window:*` (`created`, `navigation`, `did-finish-load`, `did-fail-load`, `render-process-gone`, `unresponsive`, `responsive`, `preload-error`)
  - `main:stall`, `process:uncaughtException`, `process:unhandledRejection`, `startup`, `console`
  - `permission:denied`, `git:repo-unreadable`, `git:repo-recovered`
  - renderer: `page:load`, `page:unload`, `dock:health`, `chat-zone`
- **Repeats.** One line per distinct cause, with a count, instead of one per call. Follow the landed model: `src/main/git/repoHealth.ts` logs a repo failure once when it starts and once when it clears, classified by `src/shared/gitHealth.ts`. For rate limiting use `createReportBudget` from `src/shared/diagnostics.ts`. Classify failures per `src/shared/errorStrategy.ts` (`swallowTransient`, `reportCritical`).
- **Swallowed errors.** A `catch {}` or `.catch(() => {})` needs a comment saying why the failure is expected. Otherwise it logs.
- **Context.** Failure lines carry the IDs needed to follow them: conversation, space id and root, IPC channel, tab ID.

### Acceptance
- [ ] Conventions merged into AGENTS.md next to "Error Handling", with examples and the registered tag list.
- [ ] Decision recorded on whether to enforce the swallowed-error rule with a lint rule, and on what `console.debug` in `src/main` should mean.
- [ ] WS26-8 and WS26-9 link to the section.
