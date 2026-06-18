# WS5-4: Professor correction approval guidance injection

**Branch:** `0.9/ws5-4-professor-correction-guidance`
**Card:** `01KV8HTVATZSM0XG59ZCBJQC03` - Professor P4 - correction approval -> agent-guidance injection
**Phase:** 0.9 / WS5 - Professor

## Summary

Implements the P4 correction-approval path so agent-recorded corrections become durable agent guidance only after the user approves them in the Professor panel.

- **User-gated correction injection** - Adds `ProfessorService.injectCorrectionGuidance`, `approveCorrectionGuidance`, and `withdrawCorrectionGuidance`; the MCP approve tool still only flips approval and does not inject durable correction rules.
- **Managed guidance storage** - Adds typed `agents.guidanceRules` settings storage keyed by lesson id plus a managed `.claude/CLAUDE.md` section for the default editable target.
- **Professor panel approvals** - Pending corrections show a target selector (`CLAUDE.md`, system prompt, settings key) next to Approve; approved corrections expose an undo action that withdraws the guidance and returns the lesson to pending.
- **Agent startup injection** - Approved guidance is loaded into HTTP-agentic system prompts, CLI chat prompts, spec kickoffs, and kanban card kickoff payloads while avoiding duplicate injection for HTTP-agentic brands.
- **Focused coverage** - Adds shared guidance formatting tests and keeps settings schema/default/metadata coverage intact.

## Files Changed

- `src/shared/professor.ts` - Guidance target/rule types plus canonical rule and prompt formatting helpers.
- `src/main/services/ProfessorService.ts` - Idempotent correction guidance injection, managed `.claude/CLAUDE.md` sync, withdrawal, settings-backed prompt generation, and stale-rule cleanup on delete.
- `src/main/ipc/professorHandlers.ts`, `src/preload/index.ts`, `src/preload/index.d.ts` - Renderer IPC/preload bridge for approve-with-target, withdraw, and guidance-prompt reads.
- `src/shared/settings/types.ts`, `src/shared/settings/defaults.ts`, `src/shared/settings/metadata.ts` - Adds `agents.guidanceRules`.
- `src/renderer/src/stores/professor.ts` - Store actions for correction guidance approval and withdrawal.
- `src/renderer/src/components/panels/ProfessorPanel.vue` - Pending correction target dropdown, approve flow, withdrawal action, and user toasts.
- `src/renderer/src/components/panels/chat/Chat.vue`, `src/renderer/src/composables/useKickoff.ts`, `src/main/adapters/http-agentic/session.ts` - Loads approved guidance into future agent starts across chat, spec, card, and HTTP-agentic runtimes.
- `src/main/adapters/http-agentic/tools/kleronTools.ts` - Clarifies that agent approval does not perform correction-guidance injection.
- `src/shared/__tests__/professorGuidance.test.ts`, `src/renderer/src/stores/__tests__/_harness.ts` - Guidance formatter coverage and renderer mock updates.

## Acceptance Criteria

- **Recorded correction appears pending:** Met through the existing P1 record path; P4 preserves pending correction handling in the panel.
- **Approve with target CLAUDE.md appends guidance:** Met. Default target is `claude_md`; service writes an id-keyed managed section in `.claude/CLAUDE.md`.
- **Next run sees the rule:** Met. Approved rules are returned by `professorGetGuidancePrompt` and injected into supported agent startup paths.
- **Unapprove removes it:** Met via `withdrawCorrectionGuidance`, exposed as an undo action on approved corrections.
- **No duplication on re-approval:** Met. Guidance is keyed by lesson id in settings and rendered from that map into the managed markdown section.

## Test Plan

- [x] `npm run test:run -- src/shared/__tests__/professorGuidance.test.ts src/shared/settings/__tests__/schema-split.test.ts` - 6 tests pass
- [x] `npm run typecheck` - Node and renderer typechecks pass
- [x] `npm run lint` - zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run build` - Electron main, preload, and renderer production builds pass
