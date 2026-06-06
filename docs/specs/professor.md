# Professor — Design Spec

> Status: **Design only** (no implementation yet). Forward-looking feature; not part of the
> active M3 milestone — closest in spirit to **M6 — Intelligence**. This document is written to
> be picked up and built later as its own track.

## Context & motivation

AllUrBase is an agentic command center: LLM agents (Claude Code, Cursor, etc.) write most of
the code. That erodes the **learning loop** you'd normally get from writing code yourself — you
end up shipping features you don't fully understand. The **Professor** is a learning-
reinforcement feature that keeps tabs on what changed during a work session and, **on request**
and **after an agent finishes**, quizzes the user and holds a tutoring discussion to rebuild
that understanding.

### Locked decisions

1. **Engine: local Ollama only.** One-shot JSON for quiz generation, streaming for discussion.
   No paid agent calls. Reuses existing Ollama infrastructure.
2. **Material: reconstruct a "session digest" from already-persisted SQLite data.** No new
   event-capture / timeline ingestion layer.
3. **Triggers: manual** (command palette / shortcut / panel button) **plus a non-intrusive
   nudge when an agent run completes** (handoff). Never auto-pop a quiz or modal.
4. **Surface: a dockable Professor panel** following existing panel conventions.
5. Dark-mode only · Nuxt UI v4 · npm.

---

## 1. Session-digest derivation

### Unit of a "session"

The atomic, persistable unit is **one `conversation`** — the same identity an `agent_run` keys
on (`conversation_id`, see `src/main/services/migrations/sql/003_agent_runs.sql`) and the
identity the completion nudge resolves to. A broader "work session" spanning multiple
conversations is handled as an optional **multi-conversation digest** (union of per-conversation
digests via `conversationIds: string[]`); cross-conversation boundary detection is out of scope.

### Where the logic lives

A **new main-process service** `src/main/services/SessionDigestService.ts`, exposed over a
single IPC call `professor:buildDigest`. Rationale: the condensing logic reads `messages` +
`message_parts` + `agent_runs`, all already available in-process via `ChatDatabase.ts`. Doing
it in main avoids shipping every raw `diff-card` patch across IPC just to discard most of it.
A thin renderer composable `src/renderer/src/composables/useProfessor.ts` calls
`window.api.professorBuildDigest(input)` and owns no derivation logic.

Reuses existing `ChatDatabase.ts` reads (`getConversation`, `getMessagesByConversation`, the
agent-run reads). **No new tables for ingestion** — locked decision honored.

### Algorithm

Input: `projectPath`, `conversationIds`, optional `liveHandoff`, optional `tokenBudget`.

1. Load `conversation` row(s), `messages` (ordered by `sortOrder`), and `agent_runs` for the
   conversation(s).
2. **Files changed + patches** — iterate `message_parts` of type `diff-card`. Each part is
   `{ baselineSha, cwd, files: { filePath, patch, additions, deletions }[] }`
   (`src/renderer/src/types/chat.ts`). Aggregate per `filePath`: sum additions/deletions, keep
   the **last** patch per file (final state of turn-by-turn edits). Heuristic `action`:
   `created` if first appearance is additions-only, `deleted` if the file later vanishes, else
   `modified`.
3. **Plans** — collect `message_parts` of type `plan` (`{ content, status }`); high-signal for
   "why" questions.
4. **Decisions / warnings** — handoff is **live-only** (only `agent_runs` aggregates persist).
   - *Historical* digest: derive from `plan` content, optionally `thinking` parts (gated by
     `professor.includeThinking` and token budget), plus `agent_runs` aggregates as quantitative
     context.
   - *Live nudge* digest: pass `HandoffData.decisions` / `.warnings` (from `onParserHandoff`)
     through `SessionDigestInput.liveHandoff` as richer enrichment.
5. **Key messages** — `role:'user'` messages verbatim (intent), final agent `text` parts per
   turn. Skip raw `tool-use` / `tool-result` payloads (keep summaries only).
6. **Condense to token budget** (default ~8k tokens of digest material; cheap `chars/4`
   estimate, no tokenizer dependency), in priority order until under budget:
   - Always keep: conversation title, user message texts (truncated per-message), file list
     with add/del counts, plan summaries.
   - Patches: full patch for **top-K files by churn** (K default 5); one-line
     `filePath (+a/-d)` summary for the rest. Cap any single patch at ~120 lines with a
     `… (truncated)` marker.
   - Drop `thinking` parts first, then trim oldest agent text parts when still over budget.
7. Assemble a pre-rendered, budget-trimmed markdown block once (`promptText`) reused by both
   quiz generation and discussion grounding.

### Types — `src/shared/professor.ts`

```ts
export interface SessionDigestInput {
  conversationIds: string[]            // one-or-many (multi-conversation = whole work session)
  liveHandoff?: { decisions: string[]; warnings: string[] } | null
  tokenBudget?: number                 // default 8000
}

export interface DigestFileChange {
  filePath: string
  action: 'created' | 'modified' | 'deleted'
  additions: number
  deletions: number
  patch?: string                       // full or truncated; omitted for low-priority files
  patchTruncated?: boolean
}

export interface SessionDigest {
  conversationIds: string[]
  title: string
  generatedAt: number
  models: string[]                     // from agent_runs.model
  totals: { filesChanged: number; additions: number; deletions: number; turnCount: number; costUsd: number }
  files: DigestFileChange[]
  plans: { content: string; status: 'pending' | 'approved' | 'rejected' }[]
  decisions: string[]
  warnings: string[]
  userPrompts: string[]                // verbatim user messages (truncated)
  agentSummaries: string[]             // final agent text per turn (truncated)
  promptText: string                   // load-bearing: budget-trimmed markdown injected verbatim
}
```

---

## 2. Quiz generation

### Engine call

One-shot `window.api.ollamaGenerate(prompt, model, 'json')` (`OllamaService.generate` already
passes `format: 'json'`). Model resolved via `ollama.models.professor` → `ollama.model` →
fallback. Extend the `OllamaFeature` union (`useOllama.ts`) to include `'professor'`.

### Prompt strategy

`/api/generate` takes a single prompt string, so the system framing is a leading instruction
block:

- **Role**: "You are a CS tutor. The student used AI agents to write the code below. Generate a
  quiz that checks whether they understand WHAT changed and WHY."
- **Hard JSON contract**: "Respond with ONLY valid JSON matching this schema … no prose."
- **Difficulty + count** injected from `professor.difficulty` / `professor.questionCount`.
- **Digest injection**: append `SessionDigest.promptText` under a `--- SESSION DIGEST ---`
  delimiter.
- **Question mix**: `multiple-choice` (auto-grade anchor), `true-false` (auto-grade),
  `short-answer` (not auto-scored → routed to discussion).

### Response schema — `src/shared/professor.ts`

```ts
export type QuizQuestionType = 'multiple-choice' | 'true-false' | 'short-answer'

export interface QuizQuestion {
  id: string                           // assigned client-side if the model omits it
  type: QuizQuestionType
  prompt: string
  choices?: { key: string; text: string }[]   // MC only
  answer: string                       // MC: correct key · TF: 'true'|'false' · SA: rubric/expected
  explanation: string                  // shown in the reveal/grade step
  relatedFile?: string                 // digest file/plan this targets — enables "jump to context"
}

export interface GeneratedQuiz { questions: QuizQuestion[] }
```

### Validation / parse / fallback

- `JSON.parse(res.result)` in try/catch. On failure, one salvage pass: extract the first
  brace-balanced `{…}` block.
- Validate: every question has `prompt` + valid `type`; MC has ≥2 `choices` and an `answer`
  matching a choice key; assign `id` when missing; drop malformed questions. If fewer than
  `min(2, questionCount)` survive → treat as failure.
- **Fallbacks**:
  - Ollama unavailable (`res.ok === false`; `NOT_INSTALLED` / `NOT_READY` / `MODEL_NOT_FOUND`
    discriminants from `errorToPayload`, already surfaced in `useOllama.ts`) → inline error
    state with **Retry** + a link to AI settings.
  - Garbled JSON after salvage → still show the **review view** (useful standalone) with a
    "Generation failed — retry / try a different model" affordance.

---

## 3. Discussion mode

### Mechanism — mirror the chat store's streaming pattern

The chat store already streams Ollama via `window.api.ollamaChatStream(sessionId, messages,
model, numCtx)` and routes tokens through `window.api.onOllamaChatToken(payload => …)` keyed by
`sessionId` (see `src/renderer/src/stores/chat.ts`). The Professor reuses this verbatim with its
own session-id namespace so tokens never collide:

- Session id `professor:<conversationId>` (or a per-discussion uuid); the listener filters
  `payload.sessionId === activeSessionId`.
- **Abort**: `window.api.ollamaChatAbort(sessionId)` wired to a "Stop" button.
- **Model**: `professor` feature override (same resolution as §2).

### Grounding

First message is a **system message** = `digest.promptText` + tutoring instructions ("Be
Socratic, correct misconceptions, reference specific files/functions"). The user's quiz results
(which questions were right/wrong) are appended so the tutor targets weak spots. Subsequent
turns append `{ role:'user'|'assistant', content }` pairs.

### Reuse vs. divergence from chat

- **Reuses**: token accumulation + markdown rendering used by the chat transcript.
- **Differs**: does **not** create `conversation` / `messages` rows in the chat DB (it's not an
  agent run). Discussion turns live in the Professor's own `quiz_messages` table (§4) so a
  session can be reopened with its discussion intact. No diff-cards / permission / tool parts —
  pure text streaming. Keeps the Professor decoupled from the chat store's agent lifecycle.

---

## 4. Persistence model

### Migration — `src/main/services/migrations/sql/005_professor.sql`

Auto-applied by `MigrationRunner.ts` (lexical sort). `003_agent_runs.sql` style: FK
`ON DELETE CASCADE` to `conversations`, `updated_at` indexes.

```sql
-- Professor: persisted quiz sessions, questions/answers, and tutoring discussion.
-- A quiz session is scoped to one conversation (its learning material). The FK
-- ON DELETE CASCADE drops a session if its conversation is deleted.

CREATE TABLE quiz_sessions (
  id              TEXT    PRIMARY KEY,
  conversation_id TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  title           TEXT    NOT NULL DEFAULT '',
  model           TEXT    NOT NULL DEFAULT '',
  difficulty      TEXT    NOT NULL DEFAULT 'medium',
  status          TEXT    NOT NULL DEFAULT 'in_progress', -- in_progress | graded | discussed
  question_count  INTEGER NOT NULL DEFAULT 0,
  correct_count   INTEGER NOT NULL DEFAULT 0,
  digest_json     TEXT,                                   -- SessionDigest snapshot (for reopen)
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX idx_quiz_sessions_conversation ON quiz_sessions(conversation_id);
CREATE INDEX idx_quiz_sessions_updated ON quiz_sessions(updated_at DESC);

CREATE TABLE quiz_questions (
  id             TEXT    PRIMARY KEY,
  session_id     TEXT    NOT NULL REFERENCES quiz_sessions(id) ON DELETE CASCADE,
  question_index INTEGER NOT NULL,
  type           TEXT    NOT NULL,            -- multiple-choice | true-false | short-answer
  prompt         TEXT    NOT NULL,
  choices        TEXT,                        -- JSON [{key,text}] for MC
  answer         TEXT    NOT NULL DEFAULT '', -- correct key / value / rubric
  explanation    TEXT    NOT NULL DEFAULT '',
  related_file   TEXT,
  user_answer    TEXT,                        -- null until answered
  is_correct     INTEGER                      -- null until graded; 1/0 for auto-graded
);

CREATE INDEX idx_quiz_questions_session ON quiz_questions(session_id, question_index);

-- Tutoring discussion turns for a session (NOT chat-DB messages).
CREATE TABLE quiz_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT    NOT NULL REFERENCES quiz_sessions(id) ON DELETE CASCADE,
  role        TEXT    NOT NULL CHECK (role IN ('user','assistant','system')),
  content     TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX idx_quiz_messages_session ON quiz_messages(session_id, id);
```

### Shared types — `src/shared/professor.ts`

```ts
export interface QuizSession {
  id: string
  conversationId: string
  title: string
  model: string
  difficulty: 'easy' | 'medium' | 'hard'
  status: 'in_progress' | 'graded' | 'discussed'
  questionCount: number
  correctCount: number
  createdAt: number
  updatedAt: number
}

export interface CreateQuizSessionInput {
  id: string
  conversationId: string
  title: string
  model: string
  difficulty: 'easy' | 'medium' | 'hard'
  digest: SessionDigest                // persisted as digest_json
  questions: QuizQuestion[]            // inserted into quiz_questions
}

export interface PersistedQuizQuestion extends QuizQuestion {
  sessionId: string
  questionIndex: number
  userAnswer: string | null
  isCorrect: boolean | null
}

export interface QuizMessage {
  sessionId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: number
}

export interface RecordAnswerInput {
  questionId: string
  userAnswer: string
  isCorrect: boolean | null
}
```

### DB functions — added to `src/main/services/ChatDatabase.ts`

Mirror the agent-run block: each takes `projectPath` first, uses the shared
`getChatDatabase(projectPath)` connection, and `row→type` mappers like `rowToAgentRun`.
`createQuizSession`, `getQuizSession`, `listQuizSessions(conversationId?)`, `recordAnswer`,
`setSessionGraded`, `addQuizMessage`, `getQuizMessages`, `deleteQuizSession`.

### IPC + preload

Main: **new** `src/main/ipc/professorHandlers.ts` → `registerProfessorHandlers(getProjectPath)`
(same `requireProject()` guard as `registerChatDbHandlers`). Channels: `professor:buildDigest`,
`professor:createSession`, `professor:getSession`, `professor:listSessions`,
`professor:recordAnswer`, `professor:setGraded`, `professor:addMessage`, `professor:getMessages`,
`professor:deleteSession`. Register it wherever `registerChatDbHandlers` / `registerOllamaHandlers`
are wired in main bootstrap.

Preload (`src/preload/index.ts`, mirror `chatListAgentRuns` typing): `professorBuildDigest`,
`professorCreateSession`, `professorGetSession`, `professorListSessions`, `professorRecordAnswer`,
`professorSetGraded`, `professorAddMessage`, `professorGetMessages`, `professorDeleteSession`.
Ollama IPC reused as-is (no new Ollama handlers).

---

## 5. Panel UI/UX

### `src/renderer/src/components/panels/ProfessorPanel.vue`

Copies `WellbeingPanel.vue` shape: wrapped in `<DockviewProviders>`, root
`div.h-full.flex.flex-col.overflow-hidden`, `PanelEmpty` (icon `i-lucide-graduation-cap`) when
`!store.isEnabled`, `<script setup>` + a new `useProfessorStore`.

**Modes** (header tabs / segmented control + score badge + "New Quiz" button + model indicator):

- **review** ("what changed") — digest summary card: totals (`filesChanged`, +adds/−dels, turns,
  cost) as stat chips (like Wellbeing's grid); `files` list where each entry is a collapsible
  revealing the (truncated) patch in a monospace block; plans + decisions/warnings as alert
  items. Primary "Quiz me on this" button.
- **quiz** — one card per question (or paginated single-question with a progress bar):
  - MC → radio group of `choices`
  - TF → two buttons / radio group
  - short-answer → textarea
  - "Submit Answer" reveals correct/incorrect badge + `explanation`; auto-graded answers call
    `professorRecordAnswer` immediately; short-answer offers "Discuss this" instead of a score.
  - After all questions: results summary (score, weak-area list) + prominent "Discuss with
    Professor" button.
- **discussion** — scrollable message list (user right / assistant left), assistant message
  grows token-by-token, textarea + send, "Stop" while streaming (`ollamaChatAbort`). Markdown
  rendered with the same renderer the chat transcript uses.
- **history** — list of past `quiz_sessions` (title, score, date); reopen restores questions +
  discussion from the DB.

### Completion nudge (non-intrusive — never a modal, never auto-pop)

Two surfaces:
- **Primary**: a dot/badge on the Professor panel **tab** when a fresh digest is available.
- **Secondary** (panel may be closed): a small dismissible inline affordance (e.g. in the Agents
  panel run-history row, or a low-priority toast reusing the wellbeing toast infra) reading
  "Professor: review what just changed?" with **Review** (focuses the panel via `view:professor`)
  and **Dismiss**. Dismiss sets a per-conversation flag in the store so the same run never
  re-nudges.

Dark-mode only — semantic tokens (`text-muted`, `bg-elevated`, …) like Wellbeing; no light
variants. **Exact Nuxt UI v4 component APIs to be verified via the `nuxt-ui` MCP at build
time.** Likely candidates: `UTabs`, `UCard`, `URadioGroup`, `UTextarea`, `UCollapsible` /
`UAccordion`, `UProgress`, `UBadge`, `UAlert`, `UButton`.

### Registration

- `src/shared/panels.ts` → add to `PANEL_METADATA`:
  ```ts
  professor: { id: 'professor', title: 'Professor', icon: 'i-lucide-graduation-cap', defaultSlot: 'right' }
  ```
  Auto-generates `view:professor` + `panel:focus-professor` commands (via `usePanelCommands.ts`)
  and auto-offers the panel in `PanelActions.vue`.
- `src/renderer/src/components/layout/PanelHost.vue` → import `ProfessorPanel`, add
  `professorPanel: ProfessorPanel` to the components map. (`togglePanel` composes the component
  key as `panelId + 'Panel'` → `'professorPanel'`.)

---

## 6. Trigger wiring

### Completion-nudge hook point

Hook in **`src/renderer/src/stores/agentRuns.ts` → `ingestHandoff`** (not the chat store). It
already receives `HandoffData` (`decisions` / `warnings` / `filesChanged`) via `onParserHandoff`
and resolves `convId = chatStore.convIdForTerminal(handoff.agentId)` — the single authoritative
"a run just completed" signal with the richest payload. At the end of `ingestHandoff`, call
`useProfessorStore().onRunCompleted(convId, handoff)`, gated by
`professor.enabled && professor.nudgeOnCompletion`. The store records the pending nudge + the
`liveHandoff` enrichment and flips a `hasNudge` flag the panel/tab reads. **Do not build the
digest or call Ollama on the nudge** — only when the user accepts. Zero-cost, non-intrusive.

### Manual triggers — standing-policy wiring

| Surface | Change | File |
|---|---|---|
| Panel toggle command | auto-generated `view:professor` from `PANEL_METADATA` | covered by §5 + `usePanelCommands.ts` |
| Focus command | auto-generated `panel:focus-professor` | same |
| Menu | add `view:professor` to `MenuActionId` + a "Professor Panel" leaf (View section) | `src/shared/menuSchema.ts` |
| Command category/icon | add `'view:professor': 'Panels'` + icon entry | `src/shared/commands.ts` (`MENU_ACTION_CATEGORY`, `MENU_ACTION_ICON`) |
| Shortcut action | add `'professor.toggle'` to `ShortcutAction` + a `SHORTCUT_DEFAULTS` entry (e.g. unbound `''`, or `ctrl_shift_q` if free) | `src/shared/shortcuts.ts` |
| Command↔shortcut | add `'view:professor': 'professor.toggle'` | `src/shared/commands.ts` (`COMMAND_SHORTCUT_MAP`) |
| Optional "Quiz me now" | palette-only seed `professor:quiz-now` (Panels category) that opens the panel + builds a digest for the focused conversation | `src/shared/commands.ts` + `usePanelCommands.ts` or new `useProfessorCommands.ts` |

### Settings keys

Add to `SettingsSchema` (`src/shared/settings/types.ts`), `SETTINGS_METADATA`
(`src/shared/settings/metadata.ts`), and a new `'professor'` member of `SettingsGroup`:

```ts
'professor.enabled': boolean                       // default false — master gate (like wellbeing.enabled)
'professor.nudgeOnCompletion': boolean             // default true
'professor.questionCount': number                  // default 5, min 2, max 12
'professor.difficulty': 'easy' | 'medium' | 'hard' // default 'medium'
'professor.includeThinking': boolean               // default false — feed `thinking` parts into the digest?
```

Reuse `ollama.models.professor` (no schema change — `ollama.models` is already
`Record<string,string>`; document the `professor` key and update the `ollama.models`
description).

### Settings UI

- New `src/renderer/src/components/settings/SettingsProfessor.vue` (copy `SettingsWellbeing.vue`:
  `SettingsSection` wrapper, `UFormField` + `USwitch`/`USlider`/`USelect`, gated by
  `professor.enabled`). Include a model picker reading/writing `ollama.models.professor` (reuse
  the model-list fetch pattern from `SettingsAI.vue`).
- Register the tab in `src/renderer/src/components/panels/SettingsPanel.vue`: add
  `{ id: 'professor', label: 'Professor', icon: 'i-lucide-graduation-cap' }` to `sections` and a
  `<SettingsProfessor v-else-if="activeSection === 'professor'" />` branch + import.

---

## 7. File-change checklist

### shared/
- **NEW** `src/shared/professor.ts` — all Professor types (`SessionDigest`, `QuizQuestion`,
  `GeneratedQuiz`, `QuizSession`, inputs).
- `src/shared/panels.ts` — add `professor` to `PANEL_METADATA`.
- `src/shared/menuSchema.ts` — add `view:professor` to union + View leaf.
- `src/shared/commands.ts` — category, icon, `COMMAND_SHORTCUT_MAP` entry; optional
  `professor:quiz-now` seed.
- `src/shared/shortcuts.ts` — add `professor.toggle` to union + `SHORTCUT_DEFAULTS`.
- `src/shared/settings/types.ts` — 5 `professor.*` keys + `'professor'` in `SettingsGroup`;
  tweak `ollama.models` doc.
- `src/shared/settings/metadata.ts` — `SETTINGS_METADATA` entries for the 5 keys.

### main/
- **NEW** `src/main/services/migrations/sql/005_professor.sql` — `quiz_sessions`,
  `quiz_questions`, `quiz_messages`.
- **NEW** `src/main/services/SessionDigestService.ts` — digest derivation + condensing.
- `src/main/services/ChatDatabase.ts` — quiz CRUD functions.
- **NEW** `src/main/ipc/professorHandlers.ts` — `registerProfessorHandlers(getProjectPath)`.
- Main bootstrap — call `registerProfessorHandlers(getProjectPath)` (search for
  `registerChatDbHandlers(` to find the exact site).

### preload/
- `src/preload/index.ts` — `professorBuildDigest` + quiz session/message methods.

### renderer/
- **NEW** `src/renderer/src/components/panels/ProfessorPanel.vue` — review / quiz / discussion /
  history.
- `src/renderer/src/components/layout/PanelHost.vue` — import + register `professorPanel`.
- **NEW** `src/renderer/src/stores/professor.ts` — Pinia store (digest, quiz state, discussion
  stream, nudge flag, persistence calls).
- **NEW** `src/renderer/src/composables/useProfessor.ts` — thin Ollama wrapper (`generateQuiz`,
  `streamDiscussion`, `abort`) using the `professor` feature override.
- `src/renderer/src/composables/useOllama.ts` — add `'professor'` to `OllamaFeature`.
- `src/renderer/src/stores/agentRuns.ts` — call `useProfessorStore().onRunCompleted(...)` in
  `ingestHandoff` (settings-gated).
- **NEW** `src/renderer/src/components/settings/SettingsProfessor.vue`.
- `src/renderer/src/components/panels/SettingsPanel.vue` — register the Professor settings tab.
- **(Optional) NEW** `src/renderer/src/composables/useProfessorCommands.ts` — if adding
  `professor:quiz-now`; otherwise fold into `usePanelCommands.ts`.

### Phased build order
- **Phase A — panel + digest + manual quiz**: `professor.ts` types · panel registration
  (`panels.ts`, `PanelHost.vue`, menu/command/shortcut/settings wiring) · `SessionDigestService.ts`
  + `professor:buildDigest` IPC/preload · `useOllama` `professor` feature · `useProfessor.generateQuiz`
  · store · `ProfessorPanel.vue` review + quiz-taking with in-memory (non-persisted) grading ·
  settings group + `SettingsProfessor.vue`. **Ships a usable manual quiz.**
- **Phase B — persistence + history**: `005_professor.sql` · ChatDatabase quiz CRUD ·
  `professorHandlers.ts` session/answer/message channels + preload · store wiring to persist/
  reload · history view. **Survives restart.**
- **Phase C — nudge + discussion polish**: `agentRuns.ingestHandoff` nudge hook +
  `nudgeOnCompletion` setting + tab/banner nudge UI · discussion streaming
  (`ollamaChatStream`/`onOllamaChatToken`/`ollamaChatAbort`) · `quiz_messages` persistence ·
  multi-conversation digest · short-answer "discuss to grade" flow.

---

## 8. Open questions & recommended defaults

1. **Large diffs vs. context window** — top-K-by-churn full patches (K=5), one-line summaries
   for the rest, ~120-line per-patch cap, ~8k-token digest budget. Tune constants; no UI exposure
   initially.
2. **Digest scope** — **one conversation** by default (matches `agent_runs` identity and the
   nudge signal). Add a "Quiz the whole session" affordance later (union the day's conversations
   via `conversationIds[]`). No cross-conversation boundary detection now.
3. **No persisted decisions/warnings for historical digests** — handoff is live-only. Derive
   from `plan` parts + aggregates for historical digests; pass live `HandoffData` only on the
   fresh-nudge path. Accept thinner rationale for old conversations.
4. **Short-answer grading** — local models grade free text unreliably. Do **not** auto-score;
   mark ungraded and route into discussion. Only MC/TF count toward `correctCount`.
5. **Weak-model JSON reliability** — salvage-parse + validate + drop bad questions + fail-soft
   to the review view. Recommend a capable instruct model via `ollama.models.professor` in the
   settings description.
6. **File-light digests** — diff-cards only exist if the chat persisted them; older or non-diff
   agents yield thin digests. Fall back to `agent_runs.filesChanged` + user prompts + plans (quiz
   leans conceptual); surface a subtle "limited change data" note in the review view.
7. **Multiple models in one conversation** — `agent_runs` is keyed `(conversation_id, model)`.
   Aggregate across models; `SessionDigest.models` lists them so the prompt can attribute work.
8. **Discussion thread growth** — no cap initially; rely on `ON DELETE CASCADE` when the
   conversation is pruned (chat already prunes via `pruneConversations`, cascading to quiz tables
   through the FK).

---

## Reference files (for the implementer)

- `src/main/services/ChatDatabase.ts` — digest reads + new quiz CRUD
- `src/main/services/migrations/sql/` — add `005_professor.sql`; runner `MigrationRunner.ts`
- `src/renderer/src/stores/agentRuns.ts` — `ingestHandoff` is the nudge hook point
- `src/renderer/src/stores/chat.ts` — the `ollamaChatStream` / `onOllamaChatToken` /
  `ollamaChatAbort` pattern to mirror for discussion mode
- `src/main/services/OllamaService.ts` + `src/main/ipc/ollamaHandlers.ts` — engine (reused as-is)
- `src/shared/panels.ts`, `commands.ts`, `shortcuts.ts`, `settings/types.ts`, `settings/metadata.ts`
  — standing-policy wiring quartet
- `src/main/ipc/chatDbHandlers.ts` + `src/preload/index.ts` — IPC/preload triplet to copy for
  `professor:*`
- `src/renderer/src/components/panels/WellbeingPanel.vue` +
  `src/renderer/src/components/settings/SettingsWellbeing.vue` — panel + settings templates
- `src/renderer/src/types/chat.ts` — `diff-card` / `plan` message-part shapes consumed by the digest
- `src/shared/streamEvents.ts` — `HandoffData` shape for live nudge enrichment
