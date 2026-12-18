---
title: 'Spec: Fresh Mode Upgrades & Threaded Chats'
created: '2026-12-17T22:05:00.000Z'
updated: '2026-12-17T22:05:00.000Z'
---
**Status:** Cut to Board · **WS65** (`ws65/integration`, depends on `WS62`) · **0.30.0 Public Beta** · 2026-12-17 · Related to [[early-0-30-0-tweaks-and-polish]], [[spec-chat-compaction]] (WS62), [[spec-agents-panel-3]], [[spec-experience-modes]]

---

## 1. Why

Today's **Fresh Mode** (`chat.freshMode`, `src/renderer/src/stores/chat/composer.ts`) solves one real problem — firing quick one-off prompts without accumulating stale context — but leaves three major gaps:

1. **Fragmented UX.** Every Fresh send swaps the panel onto a brand-new ungrouped conversation (`swapConversationPanel`), scattering quick bursts across the sidebar with no unified view of the burst session.
2. **No clean escalation path.** When a quick burst turns out to need real follow-up — or when a single element inside *any* chat (a failing tool result, an error trace, or a questionable agent claim) deserves its own focused investigation — users have to copy-paste context into a new chat manually.
3. **Zero sibling awareness.** Even when chats live in the same Fresh stream or Chat Group, a new agent has no sanctioned read-only way to peek at a sibling burst/thread when the user refers to "what we just checked two prompts ago." (WS62 covers one-shot handoff briefs via `ChatHandoffModal`, not live sibling inspection.)

---

## 2. Locked Design Decisions

| ID | Decision | Details |
|---|---|---|
| **FT1** | **Upgrade Fresh Mode in-place** | Keep the existing Fresh Mode toggle (`ComposerControlsCluster.vue`, `ctrl_alt_shift_f`, palette command, `chat.freshMode` seed setting) as the entry point rather than adding a competing second mode. |
| **FT2** | **Continuous Fresh Stream** | When Fresh Mode is active in a chat panel, prompts and replies stack vertically in one continuous scrollable stream of collapsible **Q&A bursts**. Under the hood, each burst still runs as its own isolated conversation (zero context carry-over between sends) grouped inside a dedicated Fresh/Thread Chat Group. |
| **FT3** | **Burst spin-off: Direct promote + optional WS62 handoff** | Every burst header exposes a primary **"Continue in chat"** action (promotes that burst directly into a standalone normal chat panel keeping its exact transcript and live agent session) and a secondary menu action **"Spin off with handoff brief"** reusing WS62's `ChatHandoffModal` ([[spec-chat-compaction]], CC7) for clean-context continuation or model switching. |
| **FT4** | **Element-level spin-off from any chat** | Individual chat elements across *both* normal chats and Fresh bursts — specifically tool call results/errors, assistant response blocks, and code/output blocks — get a **"Spin off side chat"** action. It opens a new chat in the same Chat Group pre-seeded with a compact, structured context attachment of that exact element (plus parent chat/message reference), letting users interrogate a bug or hallucination without polluting the main thread. |
| **FT5** | **Group-scoped read-only agent peek (`kleron_chat_peek`)** | Add a read-only MCP tool `kleron_chat_peek` that works across **all Chat Groups** (both Fresh groups and normal Chat Groups). Strictly scoped to the calling conversation's `groupId` — agents can list sibling bursts/chats and read bounded excerpts of a specific sibling, never cross-group or cross-space. |
| **FT6** | **Lean on existing Chat Groups & WS62** | Do not create a parallel conversation store. Fresh bursts are real conversations in a Fresh-flagged Chat Group (`kind: 'fresh'`); spin-off links reuse WS62's `handoff_from_id` / provenance row pattern. |

---

## 3. Data Shapes, Storage & Tool Contracts

### 3.1 Group & Provenance Extensions

Reuse existing Chat Groups (`chatStore` / SQLite chat schema) with minimal additive fields:

```ts
export type ChatGroupKind = 'standard' | 'fresh'

export interface ChatSpinOffSource {
  sourceConversationId: string
  sourceMessageId: string
  /** e.g. 'assistant-block' | 'tool-result' | 'error' | 'code-block' | 'burst' */
  elementKind: 'burst' | 'assistant-block' | 'tool-result' | 'error' | 'code-block'
  /** Truncated plain-text excerpt seeded into the new chat's opening context */
  excerpt: string
  /** Optional tool name or heading label */
  label?: string
}
```

- **Fresh group creation:** Toggling Fresh Mode on in a clean chat (or starting a Fresh stream) lazily creates or attaches to a `kind: 'fresh'` Chat Group for the current workspace.
- **Burst storage:** Each prompt sent in the Fresh stream creates a normal conversation with `groupId = freshGroup.id` and `isFreshBurst = true`. Promoting/continuing it clears `isFreshBurst` (or moves it to a sibling standalone chat tab while leaving a lightweight "Promoted → open chat" pill in the Fresh stream).
- **Element spin-off:** Creates a new conversation in the parent's `groupId` (creating a group if the parent wasn't grouped, or attaching a `spinOffSource` provenance badge) with an editable/visible quoted context header in the opening prompt or pinned context chip.

### 3.2 `kleron_chat_peek` MCP Tool (`FT5`)

Read-only tool exposed when the active conversation belongs to a Chat Group (`groupId != null`), subject to workspace/space boundaries:

| Action | Input | Output |
|---|---|---|
| `list` | `{ action: 'list', limit?: number }` (default `20`, max `50`) | Sibling conversations in the **same `groupId`** (excluding self): `{ id, title, createdAt, updatedAt, isFreshBurst, firstUserPromptPreview, messageCount, status }` |
| `read` | `{ action: 'read', conversationId: string, tailMessages?: number, maxChars?: number }` (defaults: `12` messages, `16_000` chars) | Verifies `target.groupId === caller.groupId` (rejects otherwise). Returns bounded user/assistant/tool-summary turns with truncation metadata (`truncated: boolean`, `totalMessages: number`). |

**Guardrails:**
- Strictly read-only (no approval card required, never mutates sibling chats).
- Never leaks chats from other groups or other spaces.
- Strips raw massive tool payloads/binary blobs when summarizing turns so peeking stays token-efficient.

---

## 4. UI Surfaces, Settings, Palette & Shortcuts

### 4.1 Continuous Fresh Stream (`FT2`)
- Rendered inside the existing `Chat.vue` panel when the active view is a Fresh stream (no separate panel type required; stays seamlessly compatible with Chat/Editor mode switching).
- Each burst renders as a collapsible card (`UCard` / disclosure header) showing:
  - Prompt preview, model badge, timestamp, running/done status.
  - Inline actions: **Collapse/Expand**, **Continue in chat** (`FT3`), and **More** (`Spin off with handoff brief`, `Delete burst`).
- Older bursts auto-collapse (configurable) while the latest burst stays expanded; scrolling up expands any prior burst on demand.
- Composer remains anchored at the bottom with the Fresh Mode toggle visibly active; queued messages continue to respect the current burst while it streams.

### 4.2 Element-Level Spin-Off (`FT4`)
- Hover/context action bar on chat message blocks and tool-result cards adds a **"Spin off chat"** button (`i-lucide-git-branch-plus` or similar).
- Clicking opens a new chat panel via `useLayoutStore.resolvePosition` (respecting `Shift+click` / middle-click open conventions from [[spec-0-30-0-qol-and-fixes]] Q5) with:
  - A compact provenance chip linking back to the parent chat + message (`From: <parent title>`).
  - The selected block/error pre-attached as context above the composer, cursor focused so the user can immediately ask *"Why did this error happen?"* or *"Double-check this claim."*

### 4.3 Settings (`src/shared/settings/`)

| Key | Type | Default | `tier` | Description |
|---|---|---|---|---|
| `chat.freshMode` | `boolean` | `false` | existing (`'nimble'` / `'ungated'`) | Seed new chats in Fresh Mode (existing key). |
| `chat.freshAutoCollapsePrevious` | `boolean` | `true` | `'ungated'` (sub-setting of Fresh Mode) | Automatically collapse previous bursts in a Fresh stream when sending a new prompt. |

### 4.4 Palette & Shortcuts
- Existing `Chat: Toggle Fresh Mode` (`ctrl_alt_shift_f`) continues to work and enters/exits the Fresh stream cleanly.
- New palette commands:
  - `Chat: Promote Latest Fresh Burst to Chat`
  - `Chat: Spin Off Side Chat from Selected Element`

---

## 5. Workstream & Card Cut

| Wave | Card | Branch | Scope |
|---|---|---|---|
| **Wave 1** | `WS65-1` | `ws65/group-model-and-peek` | Add `ChatGroupKind` (`'fresh'`) + `ChatSpinOffSource` persistence/store support and implement group-scoped `kleron_chat_peek` MCP tool + unit tests (`FT5`, `FT6`). |
| **Wave 2** | `WS65-2` | `ws65/continuous-stream-ui` | Upgrade `Chat.vue` Fresh Mode into the Continuous Fresh Stream with collapsible Q&A bursts, auto-collapse setting, and direct promote + WS62 handoff spin-off (`FT1`, `FT2`, `FT3`). Depends on `WS65-1`. |
| **Wave 2** (parallel) | `WS65-3` | `ws65/element-spin-off` | Add element-level **"Spin off side chat"** action on message blocks & tool/error results with provenance chip and pre-attached context (`FT4`). Depends on `WS65-1`. |
