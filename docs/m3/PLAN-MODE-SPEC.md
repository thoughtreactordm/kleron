# Plan Mode Response Handling — Feature Spec

Plan mode is a Claude Code behavior where the agent calls `EnterPlanMode`, emits a structured markdown plan, then calls `ExitPlanMode` and waits for user confirmation before proceeding. AllUrBase currently treats these as generic tool-use events — the plan renders as flat text with no special affordance. This spec adds first-class plan mode support: detection, a dedicated plan card in chat, MarkdownPanel integration, and approve/reject confirmation flow.

**Milestone:** M3 — Upgraded Chat
**Phase:** P4 (Response Parsing & Context Cards) — plan mode is a response-parsing feature
**Dependencies:** P1 (SQLite — plan parts must persist), P2 (Multi-Chat — conversation context)

---

## Implementation Phases

This spec is structured in three tiers. Tier 1 is the immediate implementation target. Tiers 2 and 3 are future enhancements that build on Tier 1 without requiring rework.

### Tier 1 — Plan Card (implement now)

Detect plan mode boundaries in the chat store, collect plan content into a new `plan` message part, render it as a dedicated card with approve/reject buttons and a "View in Markdown" action.

### Tier 2 — Parser-Level Events (future)

Promote plan detection from the chat store into `StreamParserService`. Emit `agent:plan-start` / `agent:plan-end` events so the timeline and other consumers get plan lifecycle signals without depending on chat-layer heuristics.

### Tier 3 — Live Streaming Panel (future)

Auto-open the MarkdownPanel when a plan starts streaming. Content updates live as tokens arrive. Confirmation UI moves to the panel footer. Optionally switch to the "Planning" layout preset.

---

## Tier 1 — Detailed Design

### 1. New Message Part Type

Add `plan` to the `ChatMessagePart` union in `src/renderer/src/types/chat.ts`:

```ts
| {
    type: 'plan'
    content: string          // Raw markdown of the plan
    status: 'pending' | 'approved' | 'rejected'
  }
```

### 2. Detection — `injectPlanPart`

**Location:** `src/renderer/src/stores/chat.ts`, called from `completeAgentMessage` alongside `injectMCQPart` and `injectBinaryChoicePart`.

**Algorithm:**

1. Walk the message's `parts` array looking for a `tool-use` part where `toolName === 'EnterPlanMode'`.
2. If not found, return early (no mutation).
3. Find the matching `ExitPlanMode` tool-use part (search forward from the enter index).
4. Collect all `text` parts between the two boundary tool-use parts — join their `.text` with `\n` to form the plan content string.
5. Replace the span from `EnterPlanMode` through `ExitPlanMode` (inclusive) with a single `{ type: 'plan', content, status: 'pending' }` part.
6. Preserve all parts outside the span (preamble text before enter, trailing text after exit) untouched.
7. Update `msg.content` via `buildFlatContent`.

**Guards:**
- Skip if `parts` already contains a `plan` part (idempotency).
- If `EnterPlanMode` exists but `ExitPlanMode` does not (stream interrupted mid-plan), still inject the plan part with whatever content was collected — the user needs to see what was generated. Mark status as `'pending'`.
- Do not suppress the plan tool-use events from the "round" collapse — the plan part replaces them entirely.

**Ordering in `completeAgentMessage`:**
```
injectPlanPart(msg)           // NEW — runs first
injectMCQPart(msg)            // existing
injectBinaryChoicePart(msg)   // existing
```

Plan injection runs first because it consumes tool-use parts that MCQ/binary detection should not see.

### 3. Segment Grouping

In `ChatMessageItem.vue`, the `segments` computed adds a new case:

```ts
} else if (part.type === 'plan') {
  flushRound()
  out.push({ kind: 'plan', part })
}
```

### 4. Rendering — `ChatPlanCard.vue`

New component: `src/renderer/src/components/chat/ChatPlanCard.vue`

**Props:**
```ts
interface Props {
  content: string                        // Plan markdown
  status: 'pending' | 'approved' | 'rejected'
  disabled: boolean                      // True while streaming or after selection
}
```

**Emits:**
```ts
emit('approve')
emit('reject')
emit('openMarkdown')
```

**Layout:**

```
┌─────────────────────────────────────────────────┐
│ ● Plan                                    [📄]  │  ← header: icon + label + "Open in Markdown" button
├─────────────────────────────────────────────────┤
│                                                 │
│  Rendered markdown preview (collapsed,          │
│  max ~12 lines with fade-out, expandable)       │
│                                                 │
├─────────────────────────────────────────────────┤
│  [ ✓ Approve ]          [ ✗ Reject ]            │  ← action buttons (hidden when not pending)
└─────────────────────────────────────────────────┘
```

**States:**
- `pending` — both buttons visible, card has a subtle highlight border (e.g. `border-primary/40`)
- `approved` — card border goes green, "Approved" badge, buttons hidden
- `rejected` — card border goes muted, "Rejected" badge, buttons hidden
- `disabled` (streaming active) — buttons present but disabled, no click handlers fire

**Markdown rendering:** Reuse the existing `renderMarkdown()` utility from ChatMessageItem for inline preview. The full content goes to the MarkdownPanel on "Open in Markdown" click.

**Expand/collapse:** Default collapsed at ~12 lines (CSS `max-height` with overflow hidden + gradient fade). Click anywhere on the preview area or a "Show more" link toggles full height. Plans are often long — collapsed-by-default keeps the chat scannable.

### 5. Event Wiring — Chat.vue

In `src/renderer/src/views/Chat.vue`, handle the new emissions from ChatMessageItem (which proxies from ChatPlanCard):

```ts
async function submitPlanApproval(
  part: Extract<ChatMessagePart, { type: 'plan' }>,
  approved: boolean
): Promise<void> {
  if (chatStore.isStreaming) return
  part.status = approved ? 'approved' : 'rejected'

  // Send confirmation to the agent via stream session stdin.
  // Claude Code expects a user message after ExitPlanMode.
  // "yes" proceeds with execution, anything else re-enters planning.
  input.value = approved ? 'yes' : 'no'
  await onSubmit()
}
```

The ChatMessageItem template adds:
```html
<ChatPlanCard
  v-else-if="seg.kind === 'plan'"
  :content="seg.part.content"
  :status="seg.part.status"
  :disabled="chatStore.isStreaming || seg.part.status !== 'pending'"
  @approve="submitPlanApproval(seg.part, true)"
  @reject="submitPlanApproval(seg.part, false)"
  @open-markdown="openPlanInMarkdown(seg.part.content)"
/>
```

### 6. MarkdownPanel Integration

"Open in Markdown" creates a virtual (unsaved) document and opens it:

```ts
function openPlanInMarkdown(content: string): void {
  const markdownStore = useMarkdownStore()
  const { ensureVisible } = useMarkdownPanel()

  const doc: MarkdownDoc = {
    id: crypto.randomUUID(),
    filename: 'plan.md',
    filepath: '',             // Empty = unsaved/virtual
    title: 'Agent Plan',
    isDirty: false,           // Read-only preview, not a user edit
    content
  }

  markdownStore.openTab(doc)
  ensureVisible()
}
```

The empty `filepath` means the MarkdownPanel treats it as an unsaved buffer. If the user edits and saves, the normal "Save As" flow kicks in. No new MarkdownPanel logic needed.

### 7. SQLite Persistence

The `plan` part type must round-trip through the database. Since P1 stores parts as typed JSON rows in `message_parts`, the new type serializes naturally — `type: 'plan'`, `content`, and `status` are all primitive fields. No schema migration needed beyond ensuring the part-type column accepts `'plan'`.

Verify:
- Plan parts persist and reload with correct `status`
- A conversation with an approved plan, when reloaded, shows the green "Approved" badge (not pending buttons)

### 8. Summary of Files Changed

| File | Change |
|------|--------|
| `src/renderer/src/types/chat.ts` | Add `plan` to `ChatMessagePart` union |
| `src/renderer/src/stores/chat.ts` | Add `injectPlanPart()`, call it in `completeAgentMessage` |
| `src/renderer/src/components/chat/ChatPlanCard.vue` | New component |
| `src/renderer/src/components/chat/ChatMessageItem.vue` | Add `plan` segment kind, render `ChatPlanCard`, proxy emits |
| `src/renderer/src/views/Chat.vue` | Add `submitPlanApproval`, `openPlanInMarkdown` handlers |

No changes to main process, preload, or shared types in Tier 1.

---

## Tier 2 — Parser-Level Events

Promote detection into `StreamParserService` so the full event pipeline is plan-aware.

### Changes

1. **`src/shared/streamEvents.ts`** — Add `'agent:plan-start'` and `'agent:plan-end'` to `StreamEventType`.

2. **`src/main/services/StreamParserService.ts`** — Add a `PLAN_TOOLS` set:
   ```ts
   const PLAN_TOOLS = new Set(['EnterPlanMode', 'ExitPlanMode'])
   ```
   When a `tool_use` block matches, emit the corresponding plan event type instead of generic `agent:tool-use`.

3. **`src/renderer/src/utils/stdoutParser.ts`** — Route `agent:plan-start` / `agent:plan-end` to both the timeline store and the chat store. The chat store can then collect plan content parts between boundaries in real-time (during streaming) rather than post-hoc at completion.

4. **`src/renderer/src/stores/chat.ts`** — Switch from post-hoc `injectPlanPart` to streaming-time collection:
   - On `agent:plan-start`: set a `planCollecting` flag on the active message.
   - On `agent:reasoning` while `planCollecting`: buffer text into a plan accumulator instead of appending a text part.
   - On `agent:plan-end`: flush the accumulator into a `plan` part, clear the flag.

5. **Timeline** — `agent:plan-start` / `agent:plan-end` events appear in the timeline as plan lifecycle markers, giving observability into when agents enter planning mode.

### Why defer

Tier 1's post-hoc injection is simpler and follows the proven MCQ pattern. Tier 2 requires changes across main + renderer + shared and introduces streaming-time state management in the chat store. The UX improvement (plan card appears during streaming instead of after completion) is nice but not critical for the initial implementation.

---

## Tier 3 — Live Streaming Panel

Auto-open MarkdownPanel when a plan starts streaming and pipe content in real-time.

### Changes

1. **On `agent:plan-start`**: Auto-call `openPlanInMarkdown('')` to create an empty virtual doc and reveal the panel.

2. **During plan streaming**: As plan text accumulates, update the virtual doc's `content` reactively. The MarkdownPanel's TipTap editor re-renders as content changes.

3. **Panel footer confirmation UI**: Add an optional footer slot to MarkdownPanel that shows approve/reject buttons when displaying a plan document. Clicking sends the confirmation via the same `submitPlanApproval` flow.

4. **Layout preset switch**: Optionally auto-switch to the "Planning" layout preset (chat center + markdown right) when a plan starts, and switch back to the previous preset on approval.

### Why defer

This requires MarkdownPanel changes (footer slot, reactive content updates during streaming), layout store coordination, and careful UX decisions about when to auto-switch layouts. It's the most polished experience but the highest effort and most invasive. Tier 1 + 2 deliver 90% of the value.

---

## UAT Checklist

### Tier 1

- [ ] Agent enters plan mode → plan card appears in chat after message completes
- [ ] Plan card shows collapsed markdown preview with expand/collapse toggle
- [ ] "Open in Markdown" button opens plan content in MarkdownPanel as a virtual doc
- [ ] "Approve" button sends "yes" to agent, card shows green "Approved" state
- [ ] "Reject" button sends "no" to agent, card shows muted "Rejected" state
- [ ] Buttons are disabled while agent is streaming
- [ ] Buttons are hidden after approval/rejection (not just disabled)
- [ ] Plan part persists to SQLite and reloads with correct status
- [ ] Reloaded plan card shows badge (not pending buttons) for already-decided plans
- [ ] MCQ/binary-choice detection still works on messages that don't contain plans
- [ ] Plan detection does not fire on messages without `EnterPlanMode` tool-use parts
- [ ] Interrupted plan (EnterPlanMode without ExitPlanMode) still renders with pending status

### Tier 2

- [ ] `agent:plan-start` / `agent:plan-end` events appear in timeline
- [ ] Plan card appears during streaming (not just after completion)
- [ ] Plan content updates live as tokens arrive

### Tier 3

- [ ] MarkdownPanel auto-opens and streams plan content live
- [ ] Panel footer shows approve/reject buttons for active plan
- [ ] Layout preset switches to Planning during plan mode
- [ ] Layout restores to previous preset after plan approval/rejection

---

## Open Questions

1. **Reject flow**: When the user rejects a plan, Claude typically asks for feedback on what to change. Should the reject button open the chat input with a placeholder like "What should the plan change?" to guide the user toward providing direction? Or is bare "no" sufficient?

2. **Multiple plans per message**: Can Claude enter and exit plan mode more than once in a single message? The current design handles one plan per message. If multiple are possible, `injectPlanPart` needs to handle N spans.

3. **Plan diffing**: If the agent re-plans after rejection, should the new plan card show a diff against the previous plan? This would be a Tier 2+ feature but worth designing the data model for now (e.g., linking plan parts to previous plan part IDs).

4. **Non-Claude agents**: Other agents (Cursor, Codex) don't have plan mode. The detection is tool-name-specific (`EnterPlanMode` / `ExitPlanMode`) so there's no false-positive risk, but worth noting this is a Claude-only feature for now.
