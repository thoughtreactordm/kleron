---
taskId: 01M64Q6KZH3QH8GK5M6BRJ78T6
title: 'Delegates are read-only unless the call asks for needs: [''write'']'
status: todo
priority: medium
labels:
  - delegate
  - safety
workstream: WS23
workstreamId: WS23-13
order: 15
created: '2026-10-29T20:56:38.126Z'
updated: '2026-10-29T20:56:38.126Z'
---
## Why

Today every delegate gets `write_file`/`edit_file`, whatever it was asked to do. `DELEGATE_WRITE_TOOLS` is granted unconditionally (`src/main/services/delegate/toolCatalog.ts:37`, the policy from spec-artifacts §10). A cheap model given a read-and-report brief can decide to "fix" things.

**Seen 2026-10-29:** a `read-digest` job routed to `ollama:gemma4` was asked to report on Familiar's data model. It instead "addressed a TypeScript error" by editing `src/main/familiar/store.ts`, then reverted the edit itself. It reported success, so it was never escalated. Nothing was lost, but only by luck.

[[spec-familiar-sidekick]] SK8 depends on this: Familiar will hand a lot of read and research work to cheap delegates.

## Change

A delegate's write tools are available **only when the call passes `needs: ['write']`**. Without it the delegate is read-only: read, grep, list, wiki read/search, plus `bash` behind its existing setting. This sits between today's full mode and the existing `toolless` mode (no tools at all).

Thread a `writable` flag from `kleron_delegate`'s `needs` hint through `src/main/services/delegate/index.ts`, `DelegateJobService` params and each runner:

- **KRA / HTTP / Ollama** (including the marker path): `buildDelegateTools`, `isDelegateTool` and `refuseDelegateTool` in `toolCatalog.ts` withhold and refuse `write_file`/`edit_file` when not writable. The refusal text tells the model the delegate is read-only and that the caller must pass `needs: ['write']`.
- **Claude**: `claudeDelegatePermissionArgs` drops `Write`/`Edit` from `--allowedTools` and adds them to `--disallowedTools`. `--allowedTools` is additive, so the deny side is required, as with Bash.
- **Codex**: `codexDelegateArgs` uses `--sandbox read-only` when not writable. That path already exists for `toolless`.
- **Cursor**: `cursorDelegateConfig` denies edits in the Kleron-owned `cli-config.json`.
- **Antigravity**: Cascade's native file tools write server-side. Treat any write by a read-only job as an escape through the existing `writeGuard.ts` path (stop and revert), not only out-of-root writes.

**Callers:**
- Update the `kleron_delegate` tool description (`src/main/kleron-tools/delegate.ts`) and `delegatorGuidance.ts` to say "pass `needs: ['write']` when the delegate should author files". Today the description says it *can* author files, with no condition.
- Audit internal callers that rely on writes and pass the flag explicitly: `DelegateExecutor` (artifact Refine), and Prose inline AI actions if they write.
- The router already treats a `write` hint as forcing write-capable models (`deterministicFacts.ts`). Keep that as it is.

**Docs:** add a note to spec-artifacts §10 that writes are now opt-in per call.

## Acceptance

- A delegate call without `needs: ['write']` can't modify a file on any runner brand (Claude, Codex, Cursor, Antigravity, KRA/Ollama, markers). There is a unit test per pure arg builder in `toolCatalog.ts`.
- With `needs: ['write']`, behaviour is unchanged from today.
- Artifact Refine still works.
- `npm run lint && npm run typecheck` pass.
