---
taskId: 01KWHVNXS2GZX4D1GM7JMTNXJ2
title: Professor AX1 — extraction core (ProfessorExtractionService)
status: in-review
priority: high
labels:
  - professor
  - auto-extraction
  - llm
  - feature
workstream: WS5
workstreamId: WS5-6
workstreamDependsOn:
  - WS5
dependsOn:
  - 01KV8HPMV7EZ8KFTR1FXVMSDAX
effort: xhigh
order: 5
created: '2026-07-02T16:48:03.361Z'
updated: '2026-07-02T17:41:12.233Z'
---
**Spec:** `docs/specs/professor-auto-extraction.md` §Phase 1 · Foundation card for the auto-extraction track. Depends on shipped WS5-1 (`professorService.recordLesson`).

**Goal:** New main-process `ProfessorExtractionService` that, given `(projectPath, conversationId)`, makes a one-shot LLM call over a session transcript and records structured candidate lessons that land **pending manual approval**. No change to the approval/injection/contextual-tips flow downstream.

### Locked decisions in play
- Deterministic pass (not nudge-widening — declined). Dedicated one-shot LLM call. Manual approval unchanged (all land `pending`). Dedup = per-conversation watermark + existing lesson titles as prompt context.

### Scope
- New `src/main/services/professor/ProfessorExtractionService.ts` (or alongside `ProfessorService.ts`). Given `(projectPath, conversationId)`:
  1. Resolve the **watermark** (last-extracted message offset) for the conversation; read only newer messages via `getMessagesByConversation(projectPath, conversationId)` (`ChatDatabase.ts:348`, sortOrder ASC, parts hydrated).
  2. **Condense** to a budget-trimmed transcript — build/adapt the `SessionDigestService` condenser design from `docs/specs/professor.md` §1: flatten `message_parts` (keep user text + final agent text per turn; summarize tool-use; drop raw tool payloads; cap patches/diffs).
  3. **One-shot LLM call** with a fixed system prompt → structured JSON candidates typed to `ProfessorLesson` (`type` concept|skill|correction|goal, `title`, `content`, `priority`, `tags`, `scope`). Pass existing project lesson **titles** as dedup context so the model skips near-duplicates.
  4. `JSON.parse` + validate + drop malformed candidates (mirror the salvage/validate approach in `docs/specs/professor.md` §2). For each survivor: `professorService.recordLesson({ ..., source: 'auto-extract:<conversationId>' })` → lands **pending**.
  5. **Advance the watermark.**
- For AX1, the LLM backend can be a single hardcoded engine (Ollama `/api/chat` or CLI one-shot) — the configurable selector is **AX2**. Keep the call behind a thin internal seam so AX2 can swap it.
- **Watermark storage** (open item): new column vs tiny table; chat.db (per-project, keyed by conversation) vs professor.db. Leaning chat.db. Decide and note in PR.
- Renderer refresh: recorded lessons already fire `PROFESSOR_CHANGED` → Professor panel updates for free.

### Verify
- Run against a real conversation → candidate lessons appear **pending** in the Professor panel with `source = auto-extract:*`; re-running does NOT re-extract already-watermarked messages; malformed JSON is salvaged/dropped, not crashed.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Blocks AX2/AX3/AX4. Push → in-review. Context: [[professor-auto-extraction]] spec.
