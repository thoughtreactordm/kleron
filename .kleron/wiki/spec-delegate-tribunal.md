---
title: 'Spec: Delegate Tribunal'
created: '2026-12-11T00:35:00.000Z'
updated: '2026-12-11T02:11:00.000Z'
---
# Spec: Delegate Tribunal

**Status:** Draft — Design Locked, 2026-12-10.  
**Source:** [[0-29-0-bug-fixes-tweaks-and-qol]] (Enhancements → Delegate Tribunal).  
**Related:** [[jev-decision-model-integration]], [[spec-familiar-squad]], [[spec-squad-hardening]], [[spec-experience-modes]].

---

## 1. Why

A single agent evaluating its own code, plan, or Familiar job output has blind spots and confirmation bias. Kleron already has a multi-provider `DelegateJobService`, smart routing (`resolveDelegate`), and read-only delegate sandboxing — **Delegate Tribunal** turns those primitives into a structured adversarial review pass: 2 to 6 specialized delegates grill the work in parallel inside one embedded chat component, roll up their findings live, and hand the full dossier back to the original agent to digest and respond to automatically.

---

## 2. Locked Design Decisions

| # | Decision | Details |
|---|---|---|
| **DT1** | **Four trigger paths** | (1) On-demand turn action (**Convene Tribunal** button on any completed assistant turn + `/tribunal` slash command + Command Palette), (2) one-shot **Pre-arm toggle** in the composer ("Run Tribunal after next reply"), (3) opt-in **Familiar job hook** (before moving a job to `in-review` / `done`), and (4) agent-callable **`kleron_tribunal`** MCP tool. |
| **DT2** | **Editable presets + quick launch tweak** | Users manage named **Tribunal Presets** in `Settings → Delegation` (2–6 read-only jurors each, with persona prompt + model/Smart Route/cross-brand option). Launching interactively opens a compact tweak popover (choose preset, toggle individual jurors on/off, add an optional focus note) with a one-click **Convene** button (or instant launch via `/tribunal <preset>`). |
| **DT3** | **Read-only adversarial jurors** | Every tribunal juror runs through `DelegateJobService` with `writable: false` (read-only codebase/diff/wiki inspection; never edits files or mutates git). Supports cross-brand model diversity (preferring a different brand than the originating chat when set to `cross-brand`). |
| **DT4** | **Embedded live component + deterministic progress** | Rendered as a single embedded `ChatTribunalCard.vue` (`tribunal` `ChatMessagePart`). While running, displays deterministic live progress per juror (current file/tool/step via shared `liveActivity` + live verdict badge as each finishes). On completion, presents a unified structured findings rollup across jurors + expandable per-juror breakdown tabs (optional fast-model synthesis only when > 3 jurors finish and a cheap synthesizer route is available). |
| **DT5** | **Auto-digest with cancel & anti-recursion** | Upon completion, Kleron automatically sends a structured digest turn back to the original agent (honoring the chat's active permission mode) so it addresses each finding (fixing or pushing back with evidence). A **Cancel auto-digest** button is available while the tribunal runs. **Anti-recursion:** interactive chat tribunals never chain into another auto-tribunal; Familiar jobs optionally allow at most **1** re-check pass if any juror raised a `blocker`. |

---

## 3. Data Shapes

### 3.1 Presets & Settings (`src/shared/tribunal.ts` & `src/shared/settings/`)
```ts
export type JurorModelMode =
  | { kind: 'smart-route'; tier?: 'cheap' | 'standard' | 'strong' }
  | { kind: 'cross-brand'; tier?: 'cheap' | 'standard' | 'strong' } // avoids orchestrator's brand when alternatives exist
  | { kind: 'explicit'; modelId: string }

export interface TribunalJurorSpec {
  id: string
  name: string               // e.g. 'Security Auditor', 'Edge-Case Hunter', 'DRY & Architecture'
  icon: string               // Lucide icon
  personaPrompt: string      // adversarial instructions & rubric
  model: JurorModelMode
  enabled: boolean
}

export interface TribunalPreset {
  id: string
  name: string               // e.g. 'Code Review', 'Spec & Design Audit', 'Quick Pair'
  description: string
  jurors: TribunalJurorSpec[] // validated: 2..6 active jurors
  autoDigest: boolean        // default true
  builtIn?: boolean
}
```

**Built-in presets (editable/duplicatable, restorable):**
1. **Code Review** (3 jurors): *Correctness & Edge Cases*, *Security & Boundaries*, *Architecture & DRY*
2. **Spec & Design Audit** (3 jurors): *Devil's Advocate*, *Scope & Over-Engineering*, *UX & Failure Modes*
3. **Adversarial Pair** (2 jurors): *Skeptical Reviewer*, *User Advocate*

### 3.2 Runtime Run & Structured Verdict (`src/shared/tribunal.ts`)
```ts
export type JurorVerdictLevel = 'pass' | 'concerns' | 'blocker'
export type FindingSeverity = 'blocker' | 'major' | 'minor' | 'note'

export interface TribunalFinding {
  id: string
  jurorId: string
  severity: FindingSeverity
  title: string
  detail: string
  file?: string              // workspace-relative path
  line?: number
}

export interface TribunalJurorState {
  jurorId: string
  name: string
  icon: string
  delegateJobId?: string
  modelLabel?: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  liveStep?: { icon: string; text: string } | null
  verdict?: JurorVerdictLevel
  summary?: string
  findings: TribunalFinding[]
  rawMarkdown?: string       // fallback if juror omits structured block
  durationMs?: number
  costUsd?: number
  error?: string
}

export interface TribunalRunRecord {
  id: string
  conversationId: string
  sourceMessageId?: string
  familiarJobId?: string
  presetId: string
  presetName: string
  focusNote?: string
  status: 'running' | 'synthesizing' | 'done' | 'cancelled' | 'failed'
  autoDigest: boolean
  autoDigestCancelled: boolean
  autoDigestSent: boolean
  jurors: TribunalJurorState[]
  synthesis?: string         // optional unified summary (>3 jurors or structured rollup)
  startedAt: number
  finishedAt?: number
  totalCostUsd: number
}
```

### 3.3 Chat Message Part (`src/shared/chat.ts`)
Add `{ type: 'tribunal'; tribunalId: string; snapshot: TribunalRunRecord }` to `ChatMessagePart`, rendered inline by `MessageParts.vue` → `ChatTribunalCard.vue` and persisted in SQLite messages so tribunal transcripts survive reload and remain searchable.

---

## 4. Main-Process Orchestration (`src/main/services/tribunal/TribunalService.ts`)

1. **Reuse `DelegateJobService` (Golden Rule #1):**
   - The current cap is `CONCURRENCY_PER_CONVERSATION = 4` with a per-conversation FIFO (`DelegateJobService.ts:190, 201`). Tribunal jurors get their **own** concurrency pool (keyed by tribunal id, up to 6, still respecting `exclusiveKey` at `:447` for single-slot local Ollama models) rather than raising the conversation cap, so a tribunal neither starves nor is starved by the agent's own delegates in the same chat.
   - Respect existing `agents.delegator.router.{sessionBudgetUsd, dailyBudgetUsd}` caps. Both default to `0` (`defaults.ts:248–249`), so a "warn if budget is low" check does nothing for most users; add a per-run cap (`tribunal.maxCostUsd`) checked against an estimate before launch and enforced by cancelling outstanding jurors when crossed.
2. **Context Bundle Construction (`buildTribunalPrompt`):**
   - Captures: user's goal/prompt, the target assistant reply (or last N turns if whole-conversation targeted), git diff / modified files in the chat's worktree or cwd (bounded by byte cap), optional `focusNote`, and the juror's `personaPrompt`.
   - Instructs each juror to emit a compact structured JSON verdict fence (`\`\`\`tribunal-verdict ... \`\`\``) followed by concise supporting prose; parser degrades gracefully to `rawMarkdown` + `'concerns'` if a model deviates from JSON.
3. **Live Progress Streaming:**
   - Listens to existing `DelegateJobService` `onStep` / `agent:task-updated` events, maps each juror's current tool call through the shared `describeLiveToolActivity`, and pushes throttled `tribunal:update` IPC events to the renderer.
4. **Completion & Auto-Digest:**
   - When all jurors settle (even if 1 juror fails/times out, partial results proceed cleanly):
     - Computes overall verdict (`blocker` > `concerns` > `pass`), deduplicates/groups findings by severity.
     - If `> 3` jurors succeeded and a cheap/fast synthesizer model is available, runs a short synthesis call (`timeout: 20s`, non-blocking fallback to deterministic rollup on failure).
     - If `autoDigest && !autoDigestCancelled && status === 'done'`:
       - Formats a crisp `[Tribunal Report — <presetName>]` follow-up prompt containing the unified rollup + every juror's findings (with file/line citations) and instructions to **critically evaluate** each point (fix real bugs, push back with evidence on false positives — never blindly accept bad feedback).
       - Dispatches the follow-up turn to the originating `conversationId` via `AgentSessionService` (respecting the conversation's active permission mode) and marks `autoDigestSent = true`.
5. **Familiar Integration (`src/main/familiar/squad/squadPump.ts` & `squadMain.ts`):**
   - **Existing overlap:** Squad already has a verify-and-retry loop (`squad_jobs.verify_tries` / `verify_failure` from `016_squad_job_verify.sql`, the `verify-stuck` chat part). The tribunal hook should run **as a verify step inside that loop**, reusing its retry counter and stuck handling, not as a parallel pre-review hook with its own `tribunalRetries` counter. The transition point is `squadPump.ts:300` (`job.cardId || prUrl ? 'in-review' : 'done'`).
   - Per-Familiar setting `tribunalPresetId?: string | null` and `tribunalRetryOnBlocker?: boolean` (default `false`, max 1 retry).
   - The verify step runs the configured Tribunal against the job's worktree diff + summary before the job transitions to `in-review`, and logs the tribunal summary into the Familiar thread. If any `blocker` is found and `tribunalRetryOnBlocker` is enabled, it counts as a failed verify: the dossier goes back to the job's chat for one remediation turn, tracked by the existing `verify_tries` (capped at 1 tribunal retry), and a second failure lands in the existing `verify-stuck` handling.
6. **MCP Tools (`src/main/kleron-tools/tribunal.ts`):**
   - **Constraint:** agent CLIs abandon an MCP tool call after ~60s (documented at `kleron-tools/checks.ts:5`, `preview.ts:676`, `chat.ts:110`). A 2–6 juror review takes minutes, so the tool **cannot** block until completion. Follow the `kleron_run_checks` pattern (`checks.ts`, `WAIT_MS = 45_000`).
   - `kleron_tribunal({ preset?: string, focus?: string, jurors?: Array<{ name, personaPrompt, model? }> })` — respects `agents.delegator.enabled` and `tribunal.enabled`, blocks recursive invocation inside a juror or inside an active digest turn (`MAX_TRIBUNAL_DEPTH = 1`), starts the run, waits up to `WAIT_MS`, and returns either the finished result or `{ tribunalId, status: 'running', progress }`.
   - `kleron_tribunal_await({ tribunalId })` — waits up to `WAIT_MS` again and returns the structured findings + per-juror breakdowns when done, or the running status. The calling agent digests the result in the same turn once it arrives.

---

## 5. Embedded UI (`ChatTribunalCard.vue`)

Built strictly with `@nuxt/ui` v4 (`UCard`/`chat-card`, `UBadge`, `UTabs`, `UButton`, `UProgress`, `UPopover`):
- **Header:** Scale/gavel icon (`i-lucide-scale`), preset name, progress/consensus pills (`1 Blocker · 2 Major · 3 Minor` or `2/4 deliberating…`), total cost & duration, **Cancel Tribunal** / **Cancel auto-digest** button while running.
- **Live Deliberation Strip (while running):** Compact stacked rows — one per juror — showing juror icon, name, model badge, deterministic live step (`Reading DelegateJobService.ts`), and verdict pill the instant that juror finishes.
- **Unified Findings Rollup (on completion):** Severity-sorted concise findings (with clickable workspace-relative file pills!) + optional synthesis paragraph when > 3 jurors ran.
- **Per-Juror Breakdown Tabs (`UTabs`):** Collapsed by default to keep the chat stream clean; expanding reveals a tab per juror with their full verdict, rationale, cost/duration, and an **Inspect** link into `ChatSubagentDrawer`.
- **Footer actions:** If auto-digest was cancelled or disabled, shows a one-click **Send to Agent** button; always shows **Re-run Tribunal** (manual only).

---

## 6. Settings, Palette, Shortcuts & Experience Modes

- **Settings (`SettingsDelegation.vue` → new "Tribunal" section or drill-down using WS45 `InventoryList`):**
  - `tribunal.enabled` (`boolean`, default `true` in Advanced, `false` in Lite/Nimble → `tier: { min: 'advanced' }`). Tribunal can only run when `agents.delegator.enabled` is on, and that defaults to `false` (`defaults.ts:236`). Treat `tribunal.enabled` as a sub-setting of the delegator: hide the Tribunal UI and tools while the delegator is off, and show the toggle disabled with a link to enable delegation.
  - `tribunal.maxCostUsd` (`number`, default `2.0`, `0` = unlimited; per-run cap checked against pre-launch estimate and enforced mid-run, `tier: 'ungated' // sub-setting of tribunal.enabled`)
  - `tribunal.defaultPresetId` (`string`, default `'code-review'`, `tier: 'ungated' // sub-setting of tribunal.enabled`)
  - `tribunal.presets` (`TribunalPreset[]`, `tier: 'ungated' // sub-setting of tribunal.enabled`)
  - `tribunal.autoDigest` (`boolean`, default `true`, `tier: 'ungated' // sub-setting of tribunal.enabled`)
  - `tribunal.synthesizeThreshold` (`number`, default `4`, `tier: 'ungated' // sub-setting of tribunal.enabled`)
- **Command Palette & Slash Commands:** `/tribunal [preset] [focus]`, Command Palette `Chat: Convene Delegate Tribunal`, shortcut `chat.tribunal.convene` (unbound by default to avoid clutter).

---

## 7. Proposed Workstream & Card Cut

Suggested Workstream: **WS59 — Delegate Tribunal** (integration branch: `ws59/integration` cut from `0-29-0/integration`, card branches `ws59/<slug>`).

| Order | Card | Scope |
|---|---|---|
| 1 | **WS59-1: Tribunal types, built-in presets & settings schema** | `src/shared/tribunal.ts`, `src/shared/chat.ts` (`tribunal` part), `src/shared/settings/*` + `modes.test.ts` |
| 2 | **WS59-2: TribunalService orchestration & parallel delegate runner** | `TribunalService.ts`, `DelegateJobService` per-tribunal concurrency pool (up to 6, separate from the per-conversation cap of 4), per-run cost cap, cross-brand resolution, verdict parser, auto-digest + anti-recursion + unit tests |
| 3 (parallel) | **WS59-3: IPC, `kleron_tribunal` + `kleron_tribunal_await` MCP tools & `/tribunal` trigger** | `tribunalHandlers.ts`, preload, `src/main/kleron-tools/tribunal.ts` (non-blocking start + await, `WAIT_MS` under the 60s CLI limit), turn action button + composer pre-arm toggle + launch tweak popover |
| 3 (parallel) | **WS59-4: `ChatTribunalCard.vue` embedded component** | Live juror progress rows, severity rollup, `UTabs` per-juror breakdown, cancel/re-run/send-to-agent controls + DOM tests |
| 4 (parallel) | **WS59-5: Settings → Tribunal preset editor** | `SettingsDelegation.vue` / `SettingsTribunal.vue` (`InventoryList` + juror editor + model/cross-brand picker + restore built-ins) |
| 4 (parallel) | **WS59-6: Familiar Squad Tribunal hook** | `SquadFamiliarPage.vue` opt-in preset + blocker retry toggle, `squadPump.ts` / `squadMain.ts` pre-review hook + tests |
