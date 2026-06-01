<orchestration milestone="pre-0.9-hardening" status="complete" created="2026-06-01" completed="2026-06-01">

# Pre-0.9 Hardening

> **STATUS: COMPLETE (2026-06-01).** All workstreams landed on `main`. A (A1✅ A2✅ A3-closed-invalidated A4✅), B (keystone, merged), C (Agents panel, merged), D (D1–D9 all merged). A3 was closed as premise-invalidated — the `builder-adapters` are live on the picker path, not dead code (see card note); its only real debt, the misleading name, was resolved by the D9 rename. Final gate on `main`: `npm run typecheck` clean · `npx vitest run` 111 passing (up from 87) · `npm run lint` 42-problem baseline held (37 errors/5 warnings, all pre-existing; `.claude/worktrees` added to eslint ignores). Headless-gap items (D1 providers, D3 view-moves, D4 main-process decomposition, D8 chat/git splits, D9 rename) still want a manual smoke run before tagging v0.9 — tests can't confirm panel mount / PTY spawn / live render / picker+CDP.

A consolidation pass before tagging **v0.9**. Not a feature milestone — its job is to pay down the debt and broken features that accumulated through the pivot and the JSON stream-session transport migration, and to land one keystone refactor that simultaneously fixes multi-chat concurrency, restores worktrees/FAFO/Fresh, and produces the data model for a new **Agents panel** that replaces Timeline.

This document is the orchestration source. Each `<card>` below becomes its own spec doc (`docs/pre-0.9-hardening/<workstream>-<card>-<slug>.md`) when cut.

<schema>

## Tag vocabulary

- `<context>` — Background / framing. No attributes.
- `<decision id="..." status="confirmed|open|revisit">` — A decision made or deferred during scoping. `id` is stable; reference from cards.
- `<workstream id="A|B|C|D" name="...">` — A wave of work. Cards within a workstream share a theme; dependencies cross workstreams freely.
- `<card id="A1|B2|..." status="ready|blocked|draft" depends-on="csv-of-ids" risk="low|medium|high|critical">` — A specable unit of work. `depends-on` is a CSV of card ids. Empty depends-on means no prerequisites.
- `<scope>` — What's in scope for this card. Markdown body.
- `<files>` — Key file paths the card touches. Bulleted list with `path — what changes`.
- `<regression-guard>` — Explicit "this must still work" checks. Bulleted list.
- `<open-question>` — Unresolved before the card can be cut. Markdown body.
- `<risk id="R1|...">` — Cross-cutting risk tracked at milestone level.
- `<out-of-scope>` — Explicit non-goals. Bulleted list.
</schema>

<context>

## Why this milestone exists

After the M1 pivot and the MX CLI-transport migration (one-shot `claude -p` → persistent `--input-format stream-json` sessions), several subsystems were left in a half-reconciled state. A six-front discovery audit (June 2026) established that the codebase is **young and healthy, not rotting** — ~63k LOC, 3 months old, 52 test files, only 2 TODO/FIXME markers, lean dependency footprint. A rewrite would be a trap. The right move is a bounded reconciliation, sequenced by risk: safe subtraction first, the keystone refactor second, the new panel third, broad cleanup last.

The audit also surfaced that three separately-reported problems — **multi-chat concurrency, broken worktrees, and a Timeline panel that no longer earns its keep** — are a single root cause (see findings below). That collapses what looked like three efforts into one foundational refactor plus a panel build on top.

</context>

<context>

## Codebase findings (load-bearing)

All file:line references are point-in-time (June 2026); verify against current code when cutting each spec.

### The keystone: renderer chat state is single-stream

The **main process is already fully per-conversation and concurrency-capable.** `ClaudeStreamSession` (`src/main/services/ClaudeStreamSession.ts:113`) keys every session by `conversationId`, spawns a separate parser per `terminalId` (`StreamParserService.ts:772`), and stamps each event with its own `agentId` (`stream:{convId}`). The module-level IPC batch map is keyed by id. N sessions can coexist and emit correctly-tagged events.

The **regression is entirely renderer-side**: `src/renderer/src/stores/chat.ts` models exactly one live stream. These are singletons pinned to `currentConversationId`:

- `messages` (`chat.ts:31`) — holds only the foreground conversation
- `activeTerminalId` (`chat.ts:71`), `streamingTurnTerminalId` (`chat.ts:79`), `_softStopTerminal` (`chat.ts:86`)
- `chatSession` (`chat.ts:68`) — the *only* place a `conversationId ↔ worktree` link is held
- `ollamaSessionId` (`chat.ts:423`), `lastSubmittedPrompt` (`chat.ts:162`)

Partial mitigations exist (`findStreamingMessage` and `appendPart` scan `backgroundStates` by terminalId; `alwaysRoute` in `stdoutParser.ts:191` forces lifecycle events through) — enough that a *backgrounded* turn can finish, but not stream live, and session-id/cost/status get mis-attributed to whichever conversation is focused.

**Attribution call sites that wrongly read `currentConversationId` instead of deriving convId from the emitting terminalId** (`convId = terminalId.replace('stream:','')`, pattern already at `chat.ts:294`): `setClaudeSessionId` (`chat.ts:345`), `completeAgentMessage` convId resolution (`chat.ts:260`), `getSessionStatus` (`chat.ts:112`), `streamingConversationIds` (`chat.ts:768`), `onStreamIdleEnd` (`chat.ts:939`), and the MCQ/skill/auto-title post-processing (`chat.ts:258, 321, 622`).

### Worktrees / FAFO / Fresh broke on the stream path

The stream-session send handler `streamSessionKickoff` (`Chat.vue:1519`) **bypasses the entire worktree/FAFO subsystem**, which lives only in the legacy one-shot path (`useKickoff.ts:473`). It never reads `chatStore.fafoMode`, never calls `worktreeCreate`, and `worktreesStore` is never hydrated — `window.api.worktreeList()` exists (`worktreeHandlers.ts:12`) but is called nowhere in the renderer. Fresh mode (`Chat.vue:1430`) starts a new convId but never calls `claudeStream:end` on the outgoing session, orphaning the old Claude process. `WorktreeInfo` (`types/worktree.ts:3`) tracks `terminalId` only — no `conversationId`.

Transport transition commits: `63d57f7` (StreamParserService), `308651f` (transportMode), `f9f0524` (useKickoff stream branch), `bd21fa0` (streamSessionKickoff in Chat.vue), `df6b62c` (spec autostart on stream).

### Timeline: content feed healthy, operations layer dead

`Timeline.vue` (710 lines) still receives events fine via `stdoutParser.ts`, but everything keyed on the terminal-tab + worktree model silently no-ops for stream agents (Active Worktrees section, worktree filter, status badges, worktree-aware review) because stream sessions are never registered as terminal tabs and carry no `worktreeId`. File-structure mess: four files named `TimelinePanel` (`components/timeline/TimelinePanel.vue`, `components/panels/TimelinePanel.vue` stub, `components/panels/TimelinePanelWrapper.vue`, `components/layout/spike-panels/TimelinePanel.vue`) plus `components/Timeline.vue` doing the real work. `persistCurrentRun` (`timeline.ts:257`) is deprecated but still called. See `docs/experimental/timeline-redux.md` for the full exploration this supersedes.

### Confirmed dead code (safe deletion)

- `components/layout/spike-panels/` (entire dir), `SpikeHost.vue`, `SpikePanelBody.vue` — orphaned serialization-spike artifacts; zero inbound references.
- 11 orphaned settings keys: `explorer.excludePatterns/sortOrder/compactFolders`, `git.diffLayout/defaultPullMode/fetchOnOpen/autoStageOnSave`, `timeline.panelOpen/panelWidth`, `commandPalette.maxResults/showIcons` — no UI, no consumer.
- 3 UI-only insights settings: `insights.console.showTimestamps/preserveLog`, `insights.network.preserveLog` — wired into `SettingsInsights.vue` but never read.
- `services/builder-adapters/` (`index.ts`, `vue.ts`) — pre-pivot Phase X seam; `initBuilderAdapters()` never called. Audit then likely remove.

### Builder code is LIVE, not dead (rename, do not delete)

Every meaningful file under `src/main/builder/`, `src/shared/builder/`, and the preview/insights stores is imported (traced) by the **Preview** or **Insights** panels. The "builder" name is misleading but the code is load-bearing. The *only* truly-orphaned builder code is the WS-D ("Live Edit Engine") stubs `hmrWatcher.ts` and `shared/builder/types/proposeEdit.ts`, plus ~6 registered-but-never-called IPC channels (`builder:proposeEdit/applyProposal/discardProposal/refineProposal/undoLastProposal/upgradeTier`).

### Pattern inconsistencies (maintainability)

- Pinia: 14 options-style stores vs 7 setup-style — no rule. Setup-style is the target.
- IPC: 13 organized `registerXxxHandlers()` modules vs 29 ad-hoc `ipcMain` handlers stranded in `main/index.ts` (fs:*, terminal:*, window:*, project:*).
- Error handling: 3 undocumented patterns (try-catch+rethrow, silent `.catch()` defaults, fire-and-forget). Components (100% `<script setup>`) and the shared-types boundary are already exemplary.

### God files & split risk

`chat.ts` (1461) is the **only high-risk** target — and the per-conversation refactor (Workstream B) *is* its decomposition. `main/index.ts` (1256) and `schema.ts` (1539) are low-risk mechanical extractions. `Chat.vue` (1582), `ChatMessageItem.vue` (1241), `VersionControl.vue` (1155) are medium-risk composable/child-component splits.

</context>

## Decisions

<decision id="D-PANEL" status="confirmed">
**Dedicated Agents panel, not absorption into Chat.** Replaces Timeline's right slot as the cross-agent overview and worktree-operations home. The Chat sidebar gains lightweight per-conversation status badges fed by the same `AgentRun` store, but the UIs stay visually separate. Rejected: folding runs/worktrees fully into the chat sidebar (Option B in timeline-redux) — keeps the at-a-glance overview and avoids bloating the already-large Chat.vue.
</decision>

<decision id="D-WORKTREE" status="confirmed">
**Restore per-agent worktree isolation on the stream transport.** FAFO and Fresh toggles are still wanted and must work on the default (stream-session) path. The restoration is achieved through the per-conversation refactor (Workstream B), not by re-wiring the legacy one-shot path.
</decision>

<decision id="D-NO-EVENT-DUMP" status="confirmed">
**The Agents panel shows run-level cards, not an event log.** Detailed thinking/tool/diff stream stays in Chat, where it renders better. The panel answers "what are my agents doing?"; Chat answers "what exactly did this one do?"
</decision>

<decision id="D-WSD" status="confirmed">
**Cut the WS-D / Live Edit Engine stubs.** In-preview WYSIWYG editing is not wanted — it was the Builder pipeline the Apr 2026 pivot already removed. Delete `hmrWatcher.ts`, `proposeEdit.ts`, and the ~6 dead IPC channels (card A4). Recoverable from git if a future milestone ever wants a lighter edit-in-preview.
</decision>

<decision id="D-SETTINGS" status="confirmed">
**Delete all 14 orphaned keys from the schema; backlog the real feature gaps.** No dead keys remain (leaving them is the disease this milestone treats). The feature intent behind `explorer.*`, `git.*`, and the dead `insights.*` log settings is captured in `docs/ideas/orphaned-settings-feature-gaps.md` — not committed, promote later if wanted. Card A2.
</decision>

<decision id="D-RENAME" status="confirmed">
**Rename `builder/` → `preview/`.** Approved. The misleading name is exactly the debt a hardening milestone should pay. Parent name is `preview/` (it owns the session + CDP infra Insights rides on). Scheduled LAST (card D9), after B and C are stable, and the first card to drop if the 0.9 timeline tightens. Requires A4 (WS-D cut) first.
</decision>

<decision id="D-PERSIST" status="confirmed">
**Drop timeline history; start fresh.** Old data is low-value flat events that can't be faithfully reconstructed into run aggregates, so no migration. Card C2 begins clean on the SQLite-linked `AgentRun` persistence, and gracefully clears/ignores the stale electron-store timeline key on first launch (no corrupted-read errors).
</decision>

---

<workstream id="A" name="Safe Subtraction (Wave 0)">

Pure surface reduction. No behavioral dependencies; can run immediately and in parallel with each other. Shrinks the surface before the keystone refactor.

<card id="A1" status="ready" depends-on="" risk="low">
<scope>
Delete confirmed-dead spike artifacts. Verify zero inbound references first, then remove.
</scope>
<files>
- `src/renderer/src/components/layout/spike-panels/` — delete entire directory
- `src/renderer/src/components/layout/SpikeHost.vue` — delete
- `src/renderer/src/components/layout/SpikePanelBody.vue` — delete
</files>
<regression-guard>
- `npm run typecheck` and `npm run lint` clean after deletion.
- App boots; all layout presets still apply; no Dockview panel-registration errors.
</regression-guard>
</card>

<card id="A2" status="ready" depends-on="" risk="low">
<scope>
Delete all 14 orphaned keys (11 orphaned + 3 dead insights) from the schema, defaults, metadata, and Settings.vue wiring, per D-SETTINGS. Feature intent for `explorer.*`/`git.*`/`insights.*` is already parked in `docs/ideas/orphaned-settings-feature-gaps.md` — no dead keys left behind.
</scope>
<files>
- `src/shared/settings/schema.ts` — remove orphaned keys from `SettingsSchema`, `SETTINGS_DEFAULTS`, `SETTINGS_METADATA`
- `src/renderer/src/views/Settings.vue` + `SettingsInsights.vue` — remove the 3 dead insights controls
</files>
<regression-guard>
- Settings load/migrate without error for users who had these keys persisted (migration drops unknown keys gracefully).
- No remaining references to removed keys (grep clean).
</regression-guard>
</card>

<card id="A3" status="closed-invalidated" depends-on="" risk="low">
<scope>
Audit `services/builder-adapters/` for any live caller; confirm `initBuilderAdapters()` is never invoked, then remove.

**RESOLUTION (2026-06-01): premise invalidated — NO deletion.** The audit was point-in-time stale. On current `main` the adapters are LIVE on the picker path: `useBuilder.ts:194` calls `initBuilderAdapters()`, and `enrichSelectedElement` runs inside the picker's `inspectNode` (`useBuilder.ts:124,133-134`) to fill `componentName`, which is rendered in `PreviewPanel.vue`. The call site predates the audit (added on `phasex/wsc-framework-adapter-vue-resolver`). Deleting the two files would break the build and drop the picker's component-name display. The genuine debt here — the unused multi-framework registry scaffolding (Astro/React contract built for a pivot-killed Builder) — is folded into **D9**, which rewrites these exact files during the `builder/`→`preview/` rename. No standalone work; card closed.
</scope>
<files>
- `src/renderer/src/services/builder-adapters/index.ts` — delete after audit
- `src/renderer/src/services/builder-adapters/vue.ts` — delete after audit
</files>
<regression-guard>
- Preview picker / element selection still works (the live picker path is `builderInspectorIpc` + `useBuilder`, not these adapters).
</regression-guard>
</card>

<card id="A4" status="ready" depends-on="" risk="low">
<scope>
Cut the WS-D stubs per D-WSD: delete the stub files and unregister the ~6 dead IPC channels. (Prerequisite for the D9 rename — clears Live-Edit naming ambiguity.)
</scope>
<files>
- `src/main/builder/hmrWatcher.ts` — delete
- `src/shared/builder/types/proposeEdit.ts` — delete
- builder inspector/preview IPC registration — remove `proposeEdit/applyProposal/discardProposal/refineProposal/undoLastProposal/upgradeTier` channels
- `src/preload/builder.ts` — drop the corresponding bridge methods
</files>
<regression-guard>
- Preview + Insights panels fully functional after removal (these channels are not on their live paths).
</regression-guard>
</card>

</workstream>

<workstream id="B" name="Per-Conversation Foundation (Wave 1 — keystone)">

The load-bearing refactor. Converts single-stream chat state to per-conversation keyed state, which simultaneously fixes multi-chat concurrency, restores worktrees/FAFO/Fresh on the stream path, and produces the `AgentRun` data model Workstream C consumes. Highest risk in the milestone — gated on characterization tests.

<card id="B1" status="ready" depends-on="" risk="medium">
<scope>
Write characterization tests that lock current single-chat behavior before any refactor: send → stream → tool-use parts → complete; retry/replay; conversation switch; Fresh; agent-switch warning; cost attribution. These are the safety net for B2.
</scope>
<files>
- `src/renderer/src/stores/__tests__/chat.*.test.ts` — new characterization suites
- test harness for `stdoutParser.ts` event ingestion
</files>
<regression-guard>
- Suite passes against current `main` before B2 begins; same suite must pass after B2.
</regression-guard>
</card>

<card id="B2" status="blocked" depends-on="B1" risk="critical">
<scope>
Convert chat-store singletons to per-conversation keyed maps and route every ingestion event by `convId = terminalId.replace('stream:','')` rather than by foreground `currentConversationId`. `currentConversationId` remains, but as pure UI focus only — decoupled from stream/session state.

State to convert: `messages`, `activeTerminalId`, `streamingTurnTerminalId`, `_softStopTerminal`, `chatSession`, `ollamaSessionId`, `lastSubmittedPrompt`. Fix the attribution call sites: `setClaudeSessionId`, `completeAgentMessage` convId resolution, `getSessionStatus`, `streamingConversationIds`, `onStreamIdleEnd`, and MCQ/skill/auto-title post-processing — all derive the owning convId from the event, not focus. This is also the principled decomposition of the `chat.ts` god file.
</scope>
<files>
- `src/renderer/src/stores/chat.ts` — singletons → `Map<convId, …>`; route-by-terminalId everywhere
- `src/renderer/src/utils/stdoutParser.ts` — ensure every routed event carries/derives its owning convId
- consider extracting `stores/chatMessages.ts` / `chatTerminals.ts` / `chatSession.ts` / `chatConversations.ts` per the god-file map
</files>
<regression-guard>
- B1 suite still green.
- Two conversations streaming at once: tokens land in the correct message; cost/session-id attributed to the owning conversation; switching focus mid-stream never freezes or misroutes.
- Backgrounded stream that idle-times-out is finalized (no stuck spinner).
</regression-guard>
</card>

<card id="B3" status="blocked" depends-on="B2" risk="high">
<scope>
Restore worktree-create + FAFO honoring on the stream path. `streamSessionKickoff` must read `fafo`, create-or-reuse a worktree (mirroring the one-shot logic), set `streamCwd` accordingly, bind the worktree to the per-conversation session, and call `worktreesStore.add()`.
</scope>
<files>
- `src/renderer/src/views/Chat.vue` — `streamSessionKickoff` (~1519): fafo + worktree create/reuse before computing cwd
- `src/renderer/src/composables/useKickoff.ts` — extract/share worktree-create logic (currently one-shot-only, ~473–530)
- `src/renderer/src/stores/worktrees.ts` — `add()` from the stream path
</files>
<regression-guard>
- FAFO off → agent runs in a worktree; FAFO on → runs on main. Both on the stream transport.
- Non-Claude agents (one-shot path) unaffected.
</regression-guard>
</card>

<card id="B4" status="blocked" depends-on="B2" risk="medium">
<scope>
Fix Fresh mode to cleanly end the outgoing stream session before starting a new conversation, so no orphaned Claude process lingers.
</scope>
<files>
- `src/renderer/src/views/Chat.vue` (~1430) — call `claudeStream:end` for the outgoing convId before `startNewChat()`
- `src/renderer/src/stores/chat.ts` — `startNewChat` teardown of the per-conv stream
</files>
<regression-guard>
- Fresh send terminates the previous session (no zombie process); new send streams cleanly.
</regression-guard>
</card>

<card id="B5" status="blocked" depends-on="B2" risk="medium">
<scope>
Add `conversationId` to `WorktreeInfo` and hydrate the worktrees store on project open via `worktreeList()`. Provides `byConversationId(convId)` so worktrees can be grouped by the chat that owns them — the bridge Workstream C needs.
</scope>
<files>
- `src/renderer/src/types/worktree.ts` — add `conversationId`
- `src/renderer/src/stores/worktrees.ts` — `byConversationId` getter; hydrate from `worktreeList()` on open
- `src/main/ipc/worktreeHandlers.ts` — ensure list payload carries enough to reconcile
</files>
<regression-guard>
- Reopening a project rehydrates existing worktrees into the store.
- Each conversation retains its own worktree binding across focus switches.
</regression-guard>
</card>

<card id="B6" status="blocked" depends-on="B2" risk="medium">
<scope>
Make Stop per-conversation: `stopCurrentTurn` targets the owning conversation's turn, and background conversations can be stopped independently. Honors the established STOP semantics (interrupt, not kill).
</scope>
<files>
- `src/renderer/src/stores/chat.ts` — `stopCurrentTurn` keyed by convId/terminalId, not the foreground singleton
- Stop affordance wiring in `Chat.vue` / sidebar
</files>
<regression-guard>
- Stop interrupts the intended conversation only; STOP remains interrupt-not-kill; restart injects conversation history (per existing behavior).
</regression-guard>
</card>

</workstream>

<workstream id="C" name="Agents Panel (Wave 2)">

Build the run-centric Agents panel on the per-conversation foundation and retire Timeline. Dedicated panel (D-PANEL) + sidebar badges.

<card id="C1" status="blocked" depends-on="B2,B5" risk="medium">
<scope>
Define the first-class `AgentRun` model and a store that derives runs from per-conversation state. A run links `conversationId` + optional `worktreeId` + agent/branch/status/timing/cost/filesChanged/turnCount. Worktrees are a property of a run, not a separate section.
</scope>
<files>
- `src/shared/agents/run.ts` (or `src/renderer/src/types/agentRun.ts`) — `AgentRun` interface
- `src/renderer/src/stores/agentRuns.ts` — new store; subscribes to per-conv stream state + worktrees
</files>
<regression-guard>
- A run appears for every stream-session agent (worktree and FAFO); FAFO runs show "(main)" with no worktree id.
</regression-guard>
</card>

<card id="C2" status="blocked" depends-on="C1" risk="medium">
<scope>
Persist runs by linking to the existing M3 SQLite conversation store so historical ("have run") agents survive restart. Drop the electron-store timeline persistence per D-PERSIST.
</scope>
<files>
- `src/main/ipc/chatDbHandlers.ts` / chat DB schema — run rows linked to conversations
- `src/renderer/src/stores/agentRuns.ts` — load history on open
- `src/renderer/src/stores/timeline.ts` — remove persistence (superseded)
</files>
<regression-guard>
- Reopening a project shows historical runs; no electron-store timeline reads remain.
- Stale electron-store timeline key is cleared/ignored on first launch — no corrupted-read errors (per D-PERSIST).
</regression-guard>
</card>

<card id="C3" status="blocked" depends-on="C1" risk="medium">
<scope>
Build the `AgentsPanel` component: list of run cards (agent, branch, status dot, live cost, duration, files-changed count), running runs on top, history below. No event-log feed. Expandable card for turn-level summary is optional/nice-to-have.
</scope>
<files>
- `src/renderer/src/components/panels/AgentsPanel.vue` — new
- `src/renderer/src/components/agents/AgentRunCard.vue` — new
- panel registry / Dockview wrapper for the new panel
</files>
<regression-guard>
- Live cost/status update in real time for running agents; concurrent runs each render independently.
</regression-guard>
</card>

<card id="C4" status="blocked" depends-on="C3,B5" risk="medium">
<scope>
Wire worktree operations onto run cards: `[Preview] [Merge] [Delete]`. Preview opens the worktree's preview/dev; Merge and Delete reuse the existing worktree action handlers, now reachable per-run via `byConversationId`.
</scope>
<files>
- `src/renderer/src/components/agents/AgentRunCard.vue` — action buttons
- reuse `WorktreeDiscardDialog.vue` and existing merge/review handlers (relocated from Timeline)
</files>
<regression-guard>
- Merge/Delete operate on the correct worktree for the run; Preview launches the right session; FAFO runs expose no worktree actions.
</regression-guard>
</card>

<card id="C5" status="blocked" depends-on="C3" risk="high">
<scope>
Retire Timeline. Delete `Timeline.vue` and the four `TimelinePanel`-named files; remove the timeline store and the timeline-routing branch in `stdoutParser.ts`. Register `AgentsPanel` in the panel registry, layout presets, command palette, and settings (standing policy: ship palette entries + shortcuts + settings with the feature).
</scope>
<files>
- delete: `components/Timeline.vue`, `components/timeline/TimelinePanel.vue`, `components/panels/TimelinePanel.vue`, `components/panels/TimelinePanelWrapper.vue`, `stores/timeline.ts`
- `src/renderer/src/utils/stdoutParser.ts` — drop timeline event routing
- layout presets / panel registry / `CommandPalette.vue` / settings — swap Timeline → Agents
</files>
<regression-guard>
- Every layout preset that referenced Timeline now references Agents and applies cleanly.
- No dangling imports; typecheck/lint clean.
- Chat still receives all stream events (only the timeline fork is removed).
</regression-guard>
</card>

<card id="C6" status="blocked" depends-on="C3,B2" risk="low">
<scope>
Integrate panel with multi-chat: per-conversation status badges on sidebar entries (fed by `AgentRun` state), and click-a-run → focus its conversation.
</scope>
<files>
- `src/renderer/src/components/chat/ChatSidebar.vue` — status badge per conversation
- `AgentRunCard.vue` — click sets `currentConversationId` (focus only)
</files>
<regression-guard>
- Badge reflects the true per-conversation streaming/done/error state with N>1 chats.
</regression-guard>
</card>

</workstream>

<workstream id="D" name="UI Consistency & Maintainability (Wave 3)">

Broad cleanup. Low-risk extractions and the one functional UI bug first; medium-risk component splits last. Chat-related splits (D8) sequence after Workstream B, which already decomposes that surface.

<card id="D1" status="ready" depends-on="" risk="low">
<scope>
Fix the functional bug: `InsightsPanel.vue` and `WellbeingPanel.vue` don't wrap in `DockviewProviders`, so tooltips/context menus/dropdowns lack their providers.
</scope>
<files>
- `src/renderer/src/components/panels/InsightsPanel.vue` — wrap in `DockviewProviders`
- `src/renderer/src/components/panels/WellbeingPanel.vue` — wrap in `DockviewProviders`
</files>
<regression-guard>
- Tooltips and context menus function in both panels.
</regression-guard>
</card>

<card id="D2" status="ready" depends-on="" risk="low">
<scope>
Introduce reusable `PanelHeader` and `PanelEmpty` components; adopt across panels; replace hardcoded `neutral-*`/`primary-*` Tailwind colors (notably in `InsightsPanel`) with Nuxt UI semantic tokens (`text-muted`, `border-default`, `bg-elevated`, …).
</scope>
<files>
- `src/renderer/src/components/panels/_shared/PanelHeader.vue`, `PanelEmpty.vue` — new
- adopt across Settings/Preview/Insights/Wellbeing/Markdown/Editor panels
</files>
<regression-guard>
- Visual parity or improvement; no panel loses its header actions; theme switch still propagates.
</regression-guard>
</card>

<card id="D3" status="ready" depends-on="" risk="low">
<scope>
Move misplaced "views" that are actually panel internals out of `views/`. (`Chat.vue` will already have moved/changed under Workstream B — coordinate.)
</scope>
<files>
- `src/renderer/src/views/VersionControl.vue` → `src/renderer/src/components/panels/git/VersionControlView.vue`
- `src/renderer/src/views/Chat.vue` → `components/panels/chat/` (coordinate with B)
- update imports in `GitPanel.vue` / `ChatPanel.vue`
</files>
<regression-guard>
- Only `/welcome` and `/settings` remain as routes; panels render unchanged.
</regression-guard>
</card>

<card id="D4" status="ready" depends-on="" risk="medium">
<scope>
Decompose `main/index.ts`: extract `WindowManager`, `TerminalManager` (PTY spawn/fallback/batching), formatter config + Biome worker, and startup/shutdown orchestration. Consolidate the 29 ad-hoc IPC handlers (fs:*, terminal:*, window:*, project:*) into `src/main/ipc/` modules for parity with the existing 13.
</scope>
<files>
- `src/main/index.ts` — slim to orchestration
- `src/main/window/WindowManager.ts`, `src/main/terminal/TerminalManager.ts`, `src/main/formatter/*`, `src/main/ipc/filesystemHandlers.ts`, `src/main/ipc/terminalHandlers.ts` — new
</files>
<regression-guard>
- Terminal spawn (incl. macOS fallback), file ops, formatter, window title, project open/close all behave identically.
</regression-guard>
</card>

<card id="D5" status="ready" depends-on="" risk="low">
<scope>
Split `schema.ts` into `types.ts` / `defaults.ts` / `metadata.ts` with a re-export index for backward compat. (Coordinate with A2, which edits the same file — sequence A2 first.)
</scope>
<files>
- `src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts`, `index.ts` — split
</files>
<regression-guard>
- All settings consumers compile against the re-export; no key changes.
</regression-guard>
</card>

<card id="D6" status="ready" depends-on="" risk="medium">
<scope>
Standardize the 14 options-style Pinia stores to setup-style for one convention across the store layer. (Stores touched by Workstream B are converted there — exclude them here.)
</scope>
<files>
- `src/renderer/src/stores/*` — options → setup-style migration (app, code, settings, terminal, insights, spec, layout, widgets, wellbeing, insightsFeed, previewSessions, builder; exclude B-owned stores)
</files>
<regression-guard>
- Each migrated store's consumers behave identically; reactivity preserved.
</regression-guard>
</card>

<card id="D7" status="ready" depends-on="" risk="low">
<scope>
Document and apply an IPC/store error-handling contract: validation errors throw → user-facing; transient failures use silent fallback (preserve last-known); critical state (DB writes) throws → surfaced; fire-and-forget logs only. Fix the misclassified cases (e.g. chat persistence currently fire-and-forget).
</scope>
<files>
- `src/shared/errorStrategy.ts` (doc + helpers) — new
- targeted fixes in `chat.ts` persistence, git store, IPC handlers
</files>
<regression-guard>
- No silent failure on critical DB writes; transient git failures still don't flash the UI.
</regression-guard>
</card>

<card id="D8" status="blocked" depends-on="B2" risk="medium">
<scope>
Medium-risk component splits not already covered by B: `Chat.vue` → `useFileDrop` / `useTypeaheadMenus` / `AgentSelectorBar`; `ChatMessageItem.vue` → `UserMessage` / `AgentMessage` / `MessageParts` (+ `useMessageSegments`, `useFileRefPreview`); `VersionControl.vue` → git child components + `useGitActions`. Sequenced after B to avoid churn on the same files.
</scope>
<files>
- `src/renderer/src/composables/useFileDrop.ts`, `useTypeaheadMenus.ts` — new
- `src/renderer/src/components/chat/AgentSelectorBar.vue`, `UserMessage.vue`, `AgentMessage.vue`, `MessageParts.vue` — new
- `src/renderer/src/components/git/*` — new
</files>
<regression-guard>
- File drop/paste, typeahead menus, message rendering, and all git actions behave identically.
</regression-guard>
</card>

<card id="D9" status="blocked" depends-on="A4,C4,C5" risk="medium">
<scope>
Honest rename of the misleadingly-named `builder/` surface to `preview/` (it owns the preview session + CDP infra that Insights rides on), per D-RENAME. Rename directories, types, stores, composables, and the `builder:` IPC channel prefix to `preview:` across preload + main + renderer. **Scheduled last** — after the foundation (B) and Agents panel (C) are stable — and the **first card to drop** if the 0.9 timeline tightens. Requires A4 (WS-D cut) so no Live-Edit naming needs preserving.
</scope>
<files>
- `src/main/builder/` → `src/main/preview/`
- `src/shared/builder/` → `src/shared/preview/`
- `src/main/ipc/builder*Ipc.ts` → `preview*Ipc.ts`; channel prefix `builder:` → `preview:`
- `src/preload/builder.ts` → `preview.ts`; bridge method names
- `src/renderer/src/stores/builder.ts`, `composables/useBuilder.ts` → preview/picker naming
</files>
<regression-guard>
- Exhaustive grep for `builder` before/after; zero missed channel strings (a missed `ipcMain.handle`/`invoke` pair breaks silently).
- Preview + Insights panels fully functional: picker, screenshot, CDP, insights feed all work.
- typecheck/lint clean.
</regression-guard>
</card>

</workstream>

## Cross-cutting risks

<risk id="R1">
**`chat.ts` is the highest-risk surface in the codebase.** B2 is critical-risk. Mitigation: B1 characterization tests are a hard prerequisite; B2 must keep them green. Do not begin C until B2's regression guards pass.
</risk>

<risk id="R2">
**Timeline retirement (C5) touches layout presets, command palette, and settings.** A missed reference breaks layout application silently. Mitigation: grep for every Timeline reference before deletion; verify each preset applies.
</risk>

<risk id="R3">
**Parallel-execution file overlap.** Workstreams B and D8 both touch `chat.ts`/`Chat.vue`; A2 and D5 both touch `schema.ts`. Per project policy, serialize cards that share files (B before D8; A2 before D5) and rebase worktrees on main before dispatch.
</risk>

<risk id="R4">
**Persistence cutover (C2).** Dropping electron-store timeline data is irreversible for existing users. Mitigation: D-PERSIST confirms fresh-start is acceptable (timeline history is low-value); the new run history begins clean.
</risk>

<out-of-scope>
- M3 Phase 5 elevation/demotion (background runs, "Elevate to Chat", "Run in Background") — the foundation enables it, but it ships later.
- WS-D / Live Edit Engine *implementation* (the stubs are deleted in card A4; building the feature is not in scope).
- New agent brands, orchestrator model, tool harness (M5).
- Wiki/kanban panels, RAG (M4/M6).
</out-of-scope>

## Sequencing summary

1. **Wave 0 (A1–A4):** all ready, parallel, immediate. (All gating decisions resolved.)
2. **Wave 1 (B1 → B2 → B3/B4/B5/B6):** B1 first (tests), then B2 (critical), then the feature restorations fan out.
3. **Wave 2 (C1 → C2/C3 → C4/C5/C6):** after B2+B5. C5 (Timeline retirement) last in the wave.
4. **Wave 3 (D1–D7 anytime; D8 after B2; D9 last):** low-risk cleanup can interleave with earlier waves where files don't overlap (respect R3). D8 waits on B. **D9 (`builder/`→`preview/` rename) runs dead last, after C, and is the first card to drop under time pressure.**

</orchestration>
