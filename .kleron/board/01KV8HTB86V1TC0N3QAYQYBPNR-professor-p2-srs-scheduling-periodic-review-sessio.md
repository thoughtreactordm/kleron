---
taskId: 01KV8HTB86V1TC0N3QAYQYBPNR
title: Professor P2 — SRS scheduling + periodic review sessions
status: in-review
priority: medium
labels:
  - professor
  - learning
  - scheduling
workstream: WS5
workstreamId: WS5-2
dependsOn:
  - 01KV8HPMV7EZ8KFTR1FXVMSDAX
effort: high
order: 1
created: '2026-06-16T15:46:50.757Z'
updated: '2026-06-18T16:33:35.972Z'
---
**Agent:** _tbd_ (effort: high) · Spaced-repetition algorithm + scheduled/triggered review sessions surfaced in the panel.

**Goal:** Schedule lesson reviews via an SM-2-style algorithm (ease, interval, next-review); trigger sessions at intervals or on-demand; surface review/quiz cards; update SRS state on each review.

### Scope
- `src/main/services/ProfessorService.ts` (extend) — `calculateNextReview(lesson, quality)` (SM-2), `scheduleReviewSession()`, `recordReviewResult(lessonId, quality, timeTaken)`.
- New migration `00X_professor_srs_history.sql` — `lesson_reviews` (id, lessonId, quality 0–5, timeTaken, createdAt).
- `ProfessorPanel.vue` (extend) — Review Session section: due lessons as quiz cards (0–5 difficulty), per-card ease delta + next-review estimate, Finish + summary.
- `src/renderer/src/stores/professor.ts` (extend) — review-session state + methods.
- `KleronMcpService.ts` (extend) — `kleron_professor_review_status` (due count + next-review range).
- New `SettingsProfessor.vue` — reviews on/off, frequency, session size.

### Verify
- Approved lessons get SRS metadata; sessions surface due lessons; quality feedback updates ease/interval per SM-2; settings respected.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on Professor P1. Push → in-review. Context: [[pre-1-0-backlog-triage]].
