# Professor — Automatic Lesson Extraction

> Status: **Implemented** on branch `ws5/ax1-extraction-core` (AX1–AX4 complete; off by
> default via `professor.extraction.enabled`). Extends the **shipped** WS5 Professor lesson
> system (store + SRS + contextual tips + approval/injection, all on `main`). Not to be confused
> with `docs/specs/professor.md`, which describes a separate, unbuilt quiz/tutor concept. This
> feature reuses that doc's `SessionDigestService` transcript-condensing design (see §2).
>
> **What shipped** (all four phases): `ProfessorExtractionService` + electron-free
> condense/prompt/parse core (AX1, 11 unit tests); configurable `local`|`cli` backend selector
> (AX2 — Ollama fully; Claude one-shot for cli, other brands stubbed pending verified flags);
> session-close + idle-debounced triggers via `ProfessorExtractionTriggers` (AX3); and
> `professor.extraction.*` settings + guardrails (AX4). Watermark lives in chat.db (migration
> `006`), keyed by conversation.

## Problem

The Professor "flat out fails to produce automated lessons," and the cause is structural, not a
bug:

- **No deterministic lesson extraction exists.** A lesson is created *only* when an agent
  voluntarily calls `kleron_professor_record_lesson`. Nothing analyzes a session and writes
  lessons.
- The only "automation" is a soft nudge (`professorNudge()` in
  `src/main/adapters/http-agentic/tools/kleronTools.ts`), gated by
  `professor.reinforcement.enabled`, appended to *successful* tool results. It rides on only 4
  tools (`kleron_report_progress`, `kleron_professor_list_lessons`,
  `kleron_professor_contextual_tips`, `kleron_professor_review_status`) — three of which an agent
  won't call unprompted. In practice the "record a lesson" reminder only realistically surfaces
  via `kleron_report_progress`. No call → zero lessons. Chicken-and-egg.
- Contextual tips only fire for **approved** lessons above a confidence/tag match, so an empty or
  all-pending store surfaces nothing at runtime.

## Goal

A **deterministic** pass that, at defined moments, makes a **one-shot LLM call** over a session's
transcript and records structured candidate lessons that land **pending manual approval** — no
change to the approval/injection/contextual-tips flow downstream.

## Locked decisions (from planning session 2026-07-02)

1. **Generation = deterministic extraction pass** (not widening the nudge surface; that path was
   explicitly declined).
2. **Extractor = a separate/dedicated one-shot LLM call** (not heuristic/rule-based).
3. **Approval = manual, unchanged.** All extracted lessons land `pending`; the user approves in
   the Professor panel as today. No auto-approval.
4. **Backend = configurable model.** A setting selects the extraction engine: a **sub-CLI
   one-shot** (reuses existing CLI auth — no API key/secret storage) **or** a **local model**
   (Ollama via native `/api/chat`, per the `num_ctx` constraint — never `/v1`). Reuses existing
   transport; does not bolt on the raw Anthropic SDK.
5. **Triggers = both / idle-debounced.** Fire on true session close **and** on a debounced idle
   timer so long-lived persistent stream sessions still get processed.
6. **Dedup = watermark + LLM dedup context.** Track a per-conversation last-extracted offset; feed
   only new messages, and pass existing lesson titles into the prompt so the model skips
   near-duplicates.

## Reuse map (what already exists — do NOT rebuild)

| Need | Existing asset | Location |
|---|---|---|
| Record a pending lesson | `professorService.recordLesson(input)` (auto-pending) | `src/main/services/ProfessorService.ts` |
| Lesson shape | `ProfessorLesson` (`type` concept/skill/correction/goal, title, content, source, priority, tags, srs*, approvalStatus, projectId) | `src/shared/professor.ts` |
| Global store | `userData/professor/professor.db`, `lessons` table, projectId scoping | `src/main/services/professor/sql/001_professor_lessons.sql` |
| Read a session transcript | `getMessagesByConversation(projectPath, conversationId)` (sortOrder ASC, parts hydrated) | `src/main/services/ChatDatabase.ts:348` |
| Transcript → condensed digest | `SessionDigestService` **design** (condense messages + message_parts to a token budget) | `docs/specs/professor.md` §1 (unbuilt — build or adapt) |
| Renderer refresh on new lessons | existing `PROFESSOR_CHANGED` broadcast → Professor panel | — |
| Local one-shot engine | `OllamaService` (`/api/chat`) | `src/main/services/OllamaService.ts` |
| CLI one-shot | existing CLI transport (brand-specific flags — verify per brand) | `src/main/services/ClaudeStreamSession.ts` et al. |

Session-end hook points (both funnel through `clearKleronToolConversation`,
`kleronTools.ts:195`):
- **Stream/CLI**: `proc.on('close')` — `src/main/services/ClaudeStreamSession.ts:303`
- **HTTP-agentic**: `stop(conversationId)` → `agent:complete` — `src/main/adapters/http-agentic/session.ts:653`

## Kanban (WS5 — Professor)

Cut into WS5 on 2026-07-02 (all `todo`, chained on the shipped foundation card WS5-1
`professorService.recordLesson`):

| Card | Phase | Depends on |
|---|---|---|
| **WS5-6** `01KWHVNXS2GZX4D1GM7JMTNXJ2` — AX1 extraction core | Phase 1 | WS5-1 (foundation) |
| **WS5-7** `01KWHVP9W9P02G50WZGMD16SBW` — AX2 configurable backend | Phase 2 | AX1 |
| **WS5-8** `01KWHVPKGZ3BTV3JYSD21K4DBX` — AX3 triggers | Phase 3 | AX1 |
| **WS5-9** `01KWHVPW1JNGXBENQ5ZF2M27BD` — AX4 settings + guardrails | Phase 4 | AX1 (finalizes AX2/AX3 keys) |

AX2/AX3/AX4 all fan out from AX1 rather than chaining serially — once the core lands they can go in
parallel, though AX2/AX3 consume the setting keys AX4 registers, so land AX4 first (or stub the keys).

## Plan of action (phased)

### Phase 1 — Extraction core (`ProfessorExtractionService`)
New main-process service. Given `(projectPath, conversationId)`:
1. Resolve the watermark (last-extracted offset) for the conversation; read only newer messages
   via `getMessagesByConversation`.
2. Condense to a budget-trimmed transcript (build or adapt the `SessionDigestService` condenser —
   flatten `message_parts`: keep user text + final agent text per turn; summarize tool-use; drop
   raw tool payloads; cap patches).
3. One-shot LLM call with a fixed system prompt → structured JSON candidates typed to
   `ProfessorLesson` (`type`, `title`, `content`, `priority`, `tags`, `scope`). Pass existing
   project lesson titles as dedup context.
4. `JSON.parse` + validate + drop malformed candidates (mirror the salvage/validate approach in
   `docs/specs/professor.md` §2). For each survivor call `professorService.recordLesson(...)`,
   `source = auto-extract:<conversationId>` → lands **pending**.
5. Advance the watermark.

### Phase 2 — Configurable one-shot backend
- Abstract the extraction call behind a small backend selector: `local` (Ollama `/api/chat`) vs
  `cli` (one-shot brand invocation).
- Reuse existing model-selection UI/patterns for the model picker (see `SettingsAI.vue` model-list
  fetch, and `ollama.models.*` feature-override pattern).

### Phase 3 — Triggers (both / idle-debounced)
- Fire from the session-close paths above.
- Add a debounced idle timer (N minutes after last activity per conversation) so persistent
  sessions get processed mid-life. Both paths advance the watermark so each message is extracted
  at most once.
- Skip trivial sessions below a `minMessages` floor.

### Phase 4 — Settings + guardrails (standing policy)
Add `professor.extraction.*` to `src/shared/settings/schema.ts` — **both `defaults.ts` and
`metadata.ts`** (the 1:1 split test `schema-split.test.ts` fails otherwise) — plus a settings-UI
control in `src/renderer/src/components/settings/`:
- `professor.extraction.enabled` (master, default TBD)
- `professor.extraction.backend` (`local` | `cli`) + model selection
- `professor.extraction.idleDebounceMinutes`
- `professor.extraction.minMessages` (trivial-session floor)
- `professor.extraction.maxLessonsPerRun` (queue-flood cap)

## Open items to resolve at implementation time
- **Watermark storage** — new column vs tiny table; chat.db (per-project, near the transcript) vs
  professor.db (near the lessons). Leaning chat.db since it's keyed by conversation.
- **Prompt/schema contract** — exact JSON shape and how `message_parts` (tool-use, diff-card,
  plan, thinking) are flattened into the transcript. Reuse `professor.md` §1 condensing heuristics.
- **CLI one-shot flags** — brand-specific; verify actual non-interactive flags per brand (do not
  copy flags across CLIs).

## Non-goals
- Widening the nudge surface. Auto-approval of any lesson kind. Heuristic (non-LLM) extraction.
- The quiz/tutor feature in `docs/specs/professor.md` — separate track.

## Already resolved
- The `professor.reinforcement.enabled` defaults↔metadata tripwire (from the origin memory) is
  **fixed** on `main` (commit `a91d14f`).
