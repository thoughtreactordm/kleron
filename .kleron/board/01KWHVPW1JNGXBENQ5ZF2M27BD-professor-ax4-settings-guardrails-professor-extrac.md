---
taskId: 01KWHVPW1JNGXBENQ5ZF2M27BD
title: Professor AX4 — settings + guardrails (professor.extraction.*)
status: in-review
priority: medium
labels:
  - professor
  - auto-extraction
  - settings
workstream: WS5
workstreamId: WS5-9
dependsOn:
  - 01KWHVNXS2GZX4D1GM7JMTNXJ2
effort: medium
order: 8
created: '2026-07-02T16:48:34.354Z'
updated: '2026-07-02T17:41:15.819Z'
---
**Spec:** `docs/specs/professor-auto-extraction.md` §Phase 4 · Depends on AX1. Finalizes the setting keys that AX2 (backend) and AX3 (triggers) read.

**Goal:** Surface the auto-extraction feature under settings with sane guardrails, per standing policy (every feature ships its own settings keys — not deferred to a polish pass).

### Scope
Add `professor.extraction.*` to `src/shared/settings/schema.ts` — **both `defaults.ts` AND `metadata.ts`** (the 1:1 split test `schema-split.test.ts` fails if a key is registered in one but not the other — cf. the `professor.reinforcement.enabled` tripwire fixed in `a91d14f`). Plus a settings-UI control in `SettingsProfessor.vue`:
- `professor.extraction.enabled` — master toggle (default TBD; lean **off** until the extractor is proven).
- `professor.extraction.backend` — `local` | `cli` + model selection (consumed by AX2).
- `professor.extraction.idleDebounceMinutes` — idle-trigger window (consumed by AX3).
- `professor.extraction.minMessages` — trivial-session floor (consumed by AX3).
- `professor.extraction.maxLessonsPerRun` — queue-flood cap (consumed by AX1's record loop).

All extraction controls disabled in the UI when `!professor.enabled` or `!professor.extraction.enabled`.

### Verify
- Keys present in defaults + metadata; `schema-split.test.ts` passes; toggling master off halts both triggers; `maxLessonsPerRun` caps a noisy run; UI controls gate correctly.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on AX1; finalizes keys used by AX2/AX3. Push → in-review. Context: [[professor-auto-extraction]] spec.
