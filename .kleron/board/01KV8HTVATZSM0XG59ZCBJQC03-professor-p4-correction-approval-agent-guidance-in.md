---
taskId: 01KV8HTVATZSM0XG59ZCBJQC03
title: Professor P4 — correction approval → agent-guidance injection
status: in-review
priority: medium
labels:
  - professor
  - corrections
  - agent-guidance
workstream: WS5
workstreamId: WS5-4
dependsOn:
  - 01KV8HPMV7EZ8KFTR1FXVMSDAX
effort: medium
order: 1
created: '2026-06-16T15:47:07.225Z'
updated: '2026-06-18T17:17:25.906Z'
---
**Agent:** _tbd_ (effort: medium) · Captured corrections graduate into durable agent guidance only after user approval.

**Goal:** Agent-recorded corrections surface as pending lessons; user approves; on approval, inject the rule into agent context (system-prompt fragment, project `.claude/CLAUDE.md`, or a settings key) so future runs ingest it. Agents may record but **never auto-inject**.

### Scope
- `ProfessorService.ts` (extend) — `injectCorrectionGuidance(lesson, target)` (target ∈ {system_prompt, claude_md, settings_key}); idempotent. Default target = CLAUDE.md (transparent/editable).
- `ProfessorPanel.vue` (extend) — Pending Approvals: per correction, target dropdown + Approve → service + reload context + toast.
- `.claude/CLAUDE.md` — managed `## Agent Corrections & Guidance` section (existing project-rule injection is stable).
- `src/shared/settings/schema.ts` (extend) — `agents.guidanceRules` (keyed by lessonId), loaded on agent startup (cf. `agents.mcp.alwaysAllow`).
- Reversal (stretch): Unapprove → `withdrawCorrectionGuidance(lessonId)`.

### Verify
- Recorded correction appears pending; approve with target CLAUDE.md → appended; next run sees the rule; unapprove removes it; no duplication on re-approval.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on Professor P1. Correction type is user-approval-only. Push → in-review. Context: [[pre-1-0-backlog-triage]].
