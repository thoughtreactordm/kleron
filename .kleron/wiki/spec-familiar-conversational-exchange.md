---
title: 'Spec: Familiar Conversational Exchange'
created: '2026-12-31T17:59:28.328Z'
updated: '2026-12-31T17:59:28.328Z'
---
# Spec: Familiar Conversational Exchange

**Status:** Draft · 2026-12-31 · **Source:** [[hub-2-0-bugs-and-refinement]] · **Related:** [[spec-familiar-conversational-feed]], [[spec-hub-2]], [[spec-familiar-polish-2]]

## 1. Why

[[spec-familiar-conversational-feed]] (WS54) introduced model-aware grouping, folded job rows, and "Steered" context lines, yet Familiar threads still feel like a status dumping ground rather than a two-way conversation.

Four structural gaps cause that feel:

1. **Silent steering during active jobs.** When a Familiar is working on a job, any message sent in its thread — including a direct question — is forwarded to the child job chat (`src/renderer/src/composables/useSquadThreads.ts`). The Familiar thread shows the user bubble and a cold `Steered …` context line (`src/shared/familiar/squadFeed.ts`), while the actual response lands in the job chat. The user is effectively shouting into a log.
2. **Suppressed inline identity.** `SideChatFamiliarView.vue` sets `hideFamiliarAvatars` and `popover`, hiding per-turn avatars in `AgentMessage.vue` and `SquadJobLine.vue` in favor of a single oversized perched avatar above the composer. That detaches messages from the speaker and flattens the turn-taking rhythm.
3. **Log-record copy and metadata strips.** Aside from `done` and `in-review` notes, job events render as canned status templates ("Working on X…") paired with metadata strips (`SquadJobLine.vue`). Furthermore, live activity indicators require the newest event to be `started` — once `asked` or `checks-failed` folds over it, the live heartbeat vanishes mid-run.
4. **No temporal pacing.** Grouping breaks only on a user message or model change (`squadFeed.ts`), and timestamps are disabled in Familiar threads (`ChatMessageList.vue`), so events hours or days apart collapse into a single undifferentiated block.

## 2. Goals

- **In-thread conversational steering:** Steering a running Familiar produces a brief, grounded in-thread acknowledgment or direct answer (with a deep-link pill to the underlying job chat when more detail lives there), rather than leaving the user message dangling above a static `Steered …` tag.
- **Natural turn-taking identity:** Restore subtle inline Familiar identity on conversational turns in SideChat and make the composer-perched avatar compact/harmonious (or retired once inline identity carries speaker presence cleanly).
- **Prose-first status updates:** Replace repetitive canned templates and heavy metadata strips with concise, human-readable updates, keeping technical metadata (branch, card ID, elapsed time) secondary or on hover/disclosure.
- **Reliable live state:** Keep live-activity presence accurate across `started`, `asked`, and `checks-failed` transitions until the job actually settles.
- **Temporal session dividers:** Break message groups across meaningful time gaps (e.g., >15–30 minutes or day boundaries) and show quiet relative/time separators so old updates never fuse with new conversations.

## 3. Non-goals

- Replacing the underlying job-chat execution model or moving full tool-call transcripts into the Familiar thread.
- Changing Discord/Telegram connector wire formats (though improved prose summaries can naturally benefit connectors).

## 4. Proposed Design

### 4.1 Two-way steering bridge (`useSquadThreads.ts`, `squadFeed.ts`)
- Distinguish **quick question / conversation** vs. **active job steer**:
  - When forwarding a steer to an active job, synthesize or relay a concise in-thread acknowledgment from the Familiar (e.g. confirming what was passed along, or relaying the agent's short textual reply back into the Familiar thread as a conversational turn linked to the job).
  - Surface a subtle "Sent to `<job>`" caption on the user's bubble instead of interrupting the thread with a detached system log line.

### 4.2 Speaker presence & SideChat ergonomics (`SideChatFamiliarView.vue`, `AgentMessage.vue`, `SquadJobLine.vue`)
- Re-enable compact inline speaker header / avatar at the start of each Familiar turn group in `SideChatFamiliarView`.
- Keep the perched avatar (if retained at all) strictly decorative and low-profile, or replace it with a clean header avatar + live pulse indicator so the composer area stays airy.

### 4.3 Conversational job lines & live indicator (`SquadJobLine.vue`)
- Compress default job-status rows into a single conversational sentence with optional expandable metadata (card chip, branch, check run), reserving prominent blocks for actual questions, blockers, and completed summaries.
- Compute live-running state from the job's active lifecycle status rather than checking whether the newest folded event happens to be `started`.

### 4.4 Time-aware grouping (`squadFeed.ts`, `ChatMessageList.vue`)
- Add a time-gap threshold (e.g., 20 minutes) to group-breaking logic in `squadFeed.ts`.
- Render subtle centered day / session time dividers between gaps, matching standard chat pacing without cluttering rapid back-and-forth exchanges.

## 5. Key Files

- `src/renderer/src/composables/useSquadThreads.ts`
- `src/shared/familiar/squadFeed.ts`
- `src/renderer/src/components/hub/SideChatFamiliarView.vue`
- `src/renderer/src/components/chat/SquadJobLine.vue`
- `src/renderer/src/components/chat/AgentMessage.vue`
- `src/renderer/src/components/chat/ChatMessageList.vue`

## 6. Acceptance Criteria

- Sending a message while a Familiar has an active job produces a natural in-thread conversational exchange rather than an orphan user bubble + detached `Steered` log line.
- Familiar turns in SideChat have clear speaker identity without overlapping the message stream.
- Live activity stays visible through `asked` and `checks-failed` states while a job is still active.
- Messages separated by a time gap break into separate groups with quiet time dividers.
- Routine status updates read concisely without noisy metadata chrome.
