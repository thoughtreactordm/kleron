---
taskId: 01M66WHQ3DV7S84B04WV4CQ3K3
title: 'Rename Mandate to Project access + Directives through types, store, IPC and UI'
status: todo
priority: high
labels:
  - familiar
  - architecture
  - p2.8
workstream: WS31
workstreamId: WS31-63
effort: high
order: 27
created: '2026-10-30T17:08:33.514Z'
updated: '2026-10-30T17:08:33.514Z'
---
Spec: [[spec-familiar]] §3 and §7 (amended 2026-10-30), [[spec-familiar-sidekick]] §4.3, §5. Decided at the 2026-10-30 direction review: rename all the way through, and drop "Mandates" from the UI (sidekick open question 6).

## Why
P2.7 split the mandate into `ProjectAccess` (the ceiling) and `Directive` (scope), but kept a compatibility layer. Today both models are live:
- `Mandate` still exists as a view type (`src/shared/familiar/types.ts`, `extends ProjectAccess` plus `directiveId`, `body`, `schedule`), with `MandateInput`, `MandateKind`, `MandateStatus`, `MandateAllowance`, `MandateSchedule`, `MandateAgent`.
- Access rows live in the `mandates` table (`sql/001_familiar.sql`); `runs`, `ownerships`, `notes` and `ledger` use `mandate_id`.
- IPC has `familiar:mandates`, `familiar:approveMandate`, `familiar:pauseMandates`, `familiar:resumeMandates` beside `familiar:accesses` and `familiar:directives`.
- The panel tab says **Mandates** and lists directives (`FamiliarMandates.vue`).
- About 250 `Mandate*` identifiers in 36 files, and about 1,100 lowercase `mandate` hits in 83 files (code, comments, UI copy, prompts, tool descriptions).

This card runs first in P2.8 so every later card works against the new names.

## Change
- **Types.** Remove the `Mandate` view and `MandateInput`. Callers take `ProjectAccess` plus an explicit `Directive`. Rename the helpers: `MandateAllowance` → `AccessAllowance`, `MandateAgent` → `AgentChoice`, `MandateSchedule` → `DirectiveSchedule`, `MandateKind`/`MandateStatus` → `AccessKind`/`AccessStatus`. Rename `mandates.ts` → `access.ts` (or split into `access.ts` + `directives.ts` if that reads better).
- **Store.** A migration renames `mandates` → `project_access` and every `mandate_id` → `access_id` (runs, ownerships, notes, ledger, approvals as present). Keep the `AFTER DELETE` cascade trigger working. Existing rows migrate in place; no data loss.
- **Engine.** `RunEngine`, `prompt.ts`, `supervisor.ts`, `FamiliarHost.ts`, `brief.ts`, `chain*.ts`, `upkeep/`, `kleron-tools/familiar.ts`: names, log text, recovery `stopReason`s and notice text. Prompts and tool descriptions sent to agents say "project access" and "directive".
- **IPC + preload.** Drop the `familiar:*Mandate*` channels in favour of `familiar:accesses` / `familiar:directives` (add `approveAccess`, `pauseAccess`, `resumeAccess` or equivalents). No aliases.
- **UI.** The tab becomes **Directives** (rename `FamiliarMandates.vue`). Project access is the ceiling form. Palette: "New mandate" → "New directive", "Pause all mandates" → "Pause all", etc. `@mandate` scope in the Tell bar becomes `@directive` / `@access` only. Settings copy.
- **Tests.** Rename fixtures; keep coverage.
- **Docs.** Fix any remaining "mandate" wording in the WS31 spec docs' as-built notes you touch.

## Acceptance
- `grep -ri mandate src/` hits only the migration that renames the table (and its test).
- An existing install with mandates opens with the same accesses, directives, runs, chains, notes and spend.
- Lint, typecheck and tests pass.
